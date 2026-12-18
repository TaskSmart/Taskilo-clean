import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type {
  AdapterContext,
  CommandRequest,
  ComputerActionRequest,
  ComputerInput,
  ComputerRef,
  ControlLeaseRef,
  PortableFile,
  ProcessEvent,
  SandboxProvider,
  ScreenRequest,
} from "@rakazo/adapter-kit";
import { ComputerRuntimeStateSchema } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import type { MacDesktopDriver } from "./native-desktop.js";
import { withDesktopAbort } from "./native-desktop.js";
import { DesktopSandboxProvider } from "./providers/computer/desktop/desktop-sandbox.js";

const observationSchema = z.object({
  frameId: z.string(),
  capturedAt: z.string(),
  mimeType: z.enum(["image/png", "image/jpeg"]),
  image: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  cursor: z.object({ x: z.number(), y: z.number() }).optional(),
  activeWindow: z.object({ id: z.string(), title: z.string().optional() }).optional(),
});
const refSchema = z.object({
  id: z.string(),
  botId: z.string(),
  kind: z.literal("desktop"),
  providerRef: z.string(),
  fresh: z.boolean().optional(),
  started: z.boolean().optional(),
});
const fileEntrySchema = z.object({
  path: z.string(),
  kind: z.enum(["file", "dir"]),
  size: z.number().nonnegative(),
  executable: z.boolean().optional(),
});
const actionSchema = z.object({
  completed: z.number().int().nonnegative(),
  observation: observationSchema.optional(),
});
const screenSchema = z.object({ url: z.string(), mimeType: z.string() });
const snapshotSchema = z.object({ id: z.string(), createdAt: z.string() });
const emptyResult = z.null().transform(() => undefined);
const LIMIT = 24 * 1024 * 1024;
const tokenMatches = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Authenticated local transport; the token is owned by Electron and never reaches the renderer. */
export async function startDesktopBridge(options: {
  token: string;
  port?: number;
  root: string;
  native: MacDesktopDriver;
  authorize(context: AdapterContext): Promise<boolean>;
}) {
  if (options.token.length < 32) throw new Error("A private runtime token is required.");
  const sandbox = new DesktopSandboxProvider({ root: options.root, native: options.native });
  const refs = new Map<string, { owner: string; ref: ComputerRef }>();
  const authorized = new Set<string>();
  const owners = new Map<string, string>();
  const controllers = new Map<AbortController, Promise<void>>();
  let heldForHuman = false;
  let changingControl = false;
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/json");
    if (
      req.method !== "POST" ||
      req.url !== "/rpc" ||
      req.headers.origin ||
      !tokenMatches(req.headers.authorization ?? "", `Bearer ${options.token}`)
    ) {
      res.writeHead(403).end(JSON.stringify({ error: "Forbidden" }));
      return;
    }
    const controller = new AbortController();
    let finishRequest!: () => void;
    controllers.set(
      controller,
      new Promise<void>((resolve) => {
        finishRequest = resolve;
      }),
    );
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), 300_000);
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > LIMIT) throw new Error("Runtime request exceeds its limit.");
        chunks.push(chunk);
      }
      const { method, args, context: raw } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        !raw ||
        ![raw.spaceId, raw.userId, raw.botId].every(
          (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id),
        ) ||
        !Array.isArray(args)
      )
        throw new Error("Invalid runtime scope.");
      if (
        raw.screenApplication !== undefined &&
        (typeof raw.screenApplication !== "string" ||
          raw.screenApplication.length > 60 ||
          !/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*)+$/.test(raw.screenApplication))
      )
        throw new Error("Invalid application scope.");
      const context: AdapterContext = {
        spaceId: raw.spaceId,
        userId: raw.userId,
        botId: raw.botId,
        operationId: "desktop.runtime",
        traceId: "desktop.runtime",
        signal: controller.signal,
        ...(raw.screenApplication ? { screenApplication: raw.screenApplication } : {}),
        ...(typeof raw.runId === "string" ? { runId: raw.runId } : {}),
        ...(typeof raw.screenLeaseId === "string" ? { screenLeaseId: raw.screenLeaseId } : {}),
        keepScreenWarm: raw.keepScreenWarm === true,
        cancelRunWork: raw.cancelRunWork === true,
      };
      const owner = JSON.stringify([context.spaceId, context.userId]);
      if (
        heldForHuman &&
        !["runtimeState", "setScreenControl", "releaseScreen", "stop"].includes(method)
      )
        throw new Error("Mac automation is paused while the user has control.");
      if (method !== "runtimeState" && !authorized.has(owner)) {
        if (!(await withDesktopAbort(options.authorize(context), controller.signal)))
          throw new Error("Mac runtime access was declined.");
        controller.signal.throwIfAborted();
        authorized.add(owner);
      }
      controller.signal.throwIfAborted();
      // Consent may have remained open while another request granted human control.
      if (
        heldForHuman &&
        !["runtimeState", "setScreenControl", "releaseScreen", "stop"].includes(method)
      )
        throw new Error("Mac automation is paused while the user has control.");
      let result: unknown;
      if (method === "provision") {
        const request = args[0];
        if (
          !request ||
          typeof request.botId !== "string" ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(request.botId)
        )
          throw new Error("Invalid computer identity.");
        const prior = owners.get(request.botId);
        if (prior && prior !== owner) throw new Error("Computer owner changed.");
        // Claim before filesystem IO so simultaneous provisions cannot cross owners.
        owners.set(request.botId, owner);
        const ref = await sandbox.provision({ botId: request.botId, homePath: "" }, context);
        refs.set(request.botId, { owner, ref });
        // The server stores providerRef as the future transport identity. Never expose a host path.
        result = { ...ref, providerRef: ref.id };
      } else if (method === "runtimeState") {
        result = await options.native.state(context);
      } else {
        const stored = [...refs.values()].find(
          (row) => row.ref.id === args[0]?.id && row.owner === owner,
        );
        if (!stored) throw new Error("Reconnect this Mac computer before use.");
        const ref = stored.ref;
        switch (method) {
          case "isRunning":
            result = await sandbox.isRunning(ref, context);
            break;
          case "prepare":
            result = await sandbox.prepare(ref, context);
            break;
          case "execute": {
            res.setHeader("Content-Type", "application/x-ndjson");
            for await (const event of sandbox.execute(ref, args[1], context)) {
              controller.signal.throwIfAborted();
              if (!res.write(`${JSON.stringify(event)}\n`))
                await new Promise<void>((resolve, reject) => {
                  const clean = () => {
                    res.off("drain", drained);
                    controller.signal.removeEventListener("abort", aborted);
                  };
                  const drained = () => {
                    clean();
                    resolve();
                  };
                  const aborted = () => {
                    clean();
                    reject(new Error("Mac request cancelled."));
                  };
                  res.once("drain", drained);
                  controller.signal.addEventListener("abort", aborted, { once: true });
                  if (controller.signal.aborted) aborted();
                });
            }
            res.end();
            return;
          }
          case "connectScreen":
            result = { url: `desktop://screen/${ref.id}`, mimeType: "text/plain" };
            break;
          case "setScreenControl": {
            if (
              changingControl ||
              typeof args[1] !== "boolean" ||
              typeof args[2] !== "string" ||
              !args[2]
            )
              throw new Error("Mac control change is invalid or already pending.");
            changingControl = true;
            const previouslyHeld = heldForHuman;
            if (args[1] === true) heldForHuman = true;
            try {
              result = await sandbox.setScreenControl(ref, args[1], context, args[2]);
              if (args[1] === true) {
                const pending: Promise<void>[] = [];
                for (const [active, done] of controllers)
                  if (active !== controller) {
                    active.abort();
                    pending.push(done);
                  }
                await Promise.allSettled(pending);
              } else heldForHuman = false;
            } catch (error) {
              heldForHuman = previouslyHeld;
              throw error;
            } finally {
              changingControl = false;
            }
            break;
          }
          case "releaseScreen":
            result = await sandbox.releaseScreen(ref, context);
            break;
          case "sendInput":
            throw new Error("Use this Mac directly while you have control.");
          case "observe": {
            const observation = await sandbox.observe(ref, context);
            result = { ...observation, image: Buffer.from(observation.image).toString("base64") };
            break;
          }
          case "act": {
            const value = await sandbox.act(ref, args[1], context);
            result = {
              ...value,
              ...(value.observation
                ? {
                    observation: {
                      ...value.observation,
                      image: Buffer.from(value.observation.image).toString("base64"),
                    },
                  }
                : {}),
            };
            break;
          }
          case "listFiles":
            result = await sandbox.listFiles(ref, args[1], context);
            break;
          case "readFile":
            result = Buffer.from(
              await sandbox.readFile(ref, args[1], context, {
                maxBytes: Math.min(16 * 1024 * 1024, Number(args[2]?.maxBytes) || 16 * 1024 * 1024),
              }),
            ).toString("base64");
            break;
          case "writeFile":
            result = await sandbox.writeFile(ref, {
              ...args[1],
              content: Buffer.from(args[1].content, "base64"),
            });
            break;
          case "snapshot":
            result = await sandbox.snapshot(ref, context);
            break;
          case "stop":
            result = await sandbox.stop(ref, context);
            break;
          case "destroy":
            result = await sandbox.destroy(ref, context);
            refs.delete(ref.botId);
            owners.delete(ref.botId);
            break;
          default:
            throw new Error("Unsupported Mac runtime method.");
        }
      }
      const output = JSON.stringify({ result: result ?? null });
      if (Buffer.byteLength(output) > LIMIT) throw new Error("Mac response exceeds its limit.");
      res.end(output);
    } catch (error) {
      // Requests may contain passwords; never log or echo payloads or arbitrary exceptions.
      if (!res.headersSent) res.writeHead(400);
      res.end(
        JSON.stringify({
          error:
            error instanceof Error &&
            /^(Mac |This Mac|Allow Taskilo|Unlock |Observe |The application|Another bot|Use this Mac|Connect|Reconnect|Computer owner|Unsupported Mac)/.test(
              error.message,
            )
              ? error.message
              : "Mac runtime request failed.",
        }),
      );
    } finally {
      clearTimeout(timer);
      controllers.delete(controller);
      finishRequest();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    stop: async () => {
      authorized.clear();
      for (const controller of controllers.keys()) controller.abort();
      server.closeAllConnections();
      await Promise.all([
        options.native.stop(),
        new Promise<void>((resolve) => server.close(() => resolve())),
      ]);
    },
  };
}

/** Same sandbox contract on the server/worker; all host access stays in Electron. */
export class RemoteDesktopSandboxProvider implements SandboxProvider {
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {
    const parsed = new URL(url);
    if (
      !token ||
      !["127.0.0.1", "localhost", "host.docker.internal", "[::1]"].includes(parsed.hostname) ||
      parsed.protocol !== "http:" ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    )
      throw new Error("Use an authenticated local Mac runtime.");
  }
  describe() {
    return {
      id: "desktop",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: {
        graphical: true,
        pty: false,
        snapshots: true,
        takeover: true,
        persistentHome: true,
        multiScreen: false,
      },
    };
  }
  private request(method: string, args: unknown[], context: AdapterContext) {
    return fetch(new URL("/rpc", this.url), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
      body: JSON.stringify({
        method,
        args,
        context: {
          ...context,
          signal: undefined,
          connectedConnections: undefined,
          connectedProviders: undefined,
        },
      }),
      signal: deadlineSignal(method === "execute" ? 310_000 : 30_000, context.signal),
      redirect: "error",
    });
  }
  private async call<T>(
    schema: z.ZodType<T>,
    method: string,
    args: unknown[],
    context: AdapterContext,
  ): Promise<T> {
    const response = await this.request(method, args, context);
    const value = z
      .object({ error: z.string().optional(), result: z.unknown().optional() })
      .parse(await response.json());
    if (!response.ok || value.error) throw new Error(value.error ?? "Mac runtime unavailable.");
    const parsed = schema.safeParse(value.result);
    if (!parsed.success) throw new Error("Invalid Mac runtime response.");
    return parsed.data;
  }
  async runtimeState(computer: ComputerRef, context: AdapterContext) {
    return this.call(ComputerRuntimeStateSchema, "runtimeState", [computer], context);
  }
  provision(request: { botId: string; homePath: string }, context: AdapterContext) {
    return this.call(refSchema, "provision", [request], context);
  }
  async isRunning(computer: ComputerRef, context: AdapterContext) {
    return bestEffort(
      "desktop bridge call",
      this.call(z.boolean(), "isRunning", [computer], context),
    ).then((value) => value ?? false);
  }
  prepare(computer: ComputerRef, context: AdapterContext) {
    return this.call(emptyResult, "prepare", [computer], context);
  }
  async *execute(
    computer: ComputerRef,
    request: CommandRequest,
    context: AdapterContext,
  ): AsyncIterable<ProcessEvent> {
    const response = await this.request("execute", [computer, request], context);
    if (!response.ok || !response.body) throw new Error("Mac command could not start.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        if (pending.length > LIMIT) throw new Error("Mac command output exceeded its limit.");
        while (pending.includes("\n")) {
          const end = pending.indexOf("\n");
          const line = pending.slice(0, end);
          pending = pending.slice(end + 1);
          if (line) yield JSON.parse(line) as ProcessEvent;
        }
        if (done) {
          if (pending.trim()) throw new Error("Mac command disconnected; inspect before retrying.");
          break;
        }
      }
    } finally {
      await bestEffort("desktop bridge cancel", reader.cancel());
    }
  }
  async connectScreen(computer: ComputerRef, request: ScreenRequest, context: AdapterContext) {
    const result = await this.call(screenSchema, "connectScreen", [computer, request], context);
    return { ...result, close: async () => undefined };
  }
  setScreenControl(
    computer: ComputerRef,
    interactive: boolean,
    context: AdapterContext,
    token?: string,
  ) {
    return this.call(emptyResult, "setScreenControl", [computer, interactive, token], context);
  }
  releaseScreen(computer: ComputerRef, context: AdapterContext) {
    return this.call(emptyResult, "releaseScreen", [computer], context);
  }
  sendInput(
    computer: ComputerRef,
    input: ComputerInput,
    lease: ControlLeaseRef,
    context: AdapterContext,
  ) {
    return this.call(emptyResult, "sendInput", [computer, input, lease], context);
  }
  async observe(computer: ComputerRef, context: AdapterContext) {
    const result = await this.call(observationSchema, "observe", [computer], context);
    return { ...result, image: Buffer.from(result.image, "base64") };
  }
  async act(computer: ComputerRef, request: ComputerActionRequest, context: AdapterContext) {
    const result = await this.call(actionSchema, "act", [computer, request], context);
    return {
      completed: result.completed,
      ...(result.observation
        ? {
            observation: {
              ...result.observation,
              image: Buffer.from(result.observation.image, "base64"),
            },
          }
        : {}),
    };
  }
  listFiles(computer: ComputerRef, path: string, context: AdapterContext) {
    return this.call(z.array(fileEntrySchema), "listFiles", [computer, path], context);
  }
  async readFile(
    computer: ComputerRef,
    path: string,
    context: AdapterContext,
    options?: { maxBytes?: number },
  ) {
    return Buffer.from(
      await this.call(z.string(), "readFile", [computer, path, options], context),
      "base64",
    );
  }
  writeFile(computer: ComputerRef, file: PortableFile, context: AdapterContext) {
    return this.call(
      emptyResult,
      "writeFile",
      [computer, { ...file, content: Buffer.from(file.content).toString("base64") }],
      context,
    );
  }
  async *exportWorkspace(
    computer: ComputerRef,
    context: AdapterContext,
  ): AsyncIterable<PortableFile> {
    const walk = async function* (
      provider: RemoteDesktopSandboxProvider,
      path: string,
    ): AsyncIterable<PortableFile> {
      for (const entry of await provider.listFiles(computer, path, context)) {
        if (entry.kind === "dir") yield* walk(provider, entry.path);
        else
          yield {
            path: entry.path,
            content: await provider.readFile(computer, entry.path, context),
            executable: entry.executable,
          };
      }
    };
    yield* walk(this, "");
  }
  async importWorkspace(
    computer: ComputerRef,
    files: AsyncIterable<PortableFile>,
    context: AdapterContext,
  ) {
    for await (const file of files) await this.writeFile(computer, file, context);
  }
  snapshot(computer: ComputerRef, context: AdapterContext) {
    return this.call(snapshotSchema, "snapshot", [computer], context);
  }
  stop(computer: ComputerRef, context: AdapterContext) {
    return this.call(emptyResult, "stop", [computer], context);
  }
  destroy(computer: ComputerRef, context: AdapterContext) {
    return this.call(emptyResult, "destroy", [computer], context);
  }
}
