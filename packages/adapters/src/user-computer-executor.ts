import { createHash } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import type { AdapterContext, ComputerRef, ProcessEvent } from "@rakazo/adapter-kit";
import { UserDevicePairResponseSchema, userDeviceOrigin } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import { UserDeviceOperationError } from "./computers/host/user-device-client.js";
import type { UserComputerRequest } from "./computers/host/user-device-protocol.js";
import {
  USER_DEVICE_MAX_MESSAGE_BYTES,
  userComputerRequest,
} from "./computers/host/user-device-protocol.js";
import { withDesktopAbort } from "./native-desktop.js";

export const userComputerEnvironment = z.strictObject({
  home: z.string().min(1).max(4096),
  shell: z.string().min(1).max(4096),
  platform: z.enum(["darwin", "win32", "linux"]),
});
export const userComputerProcessEvent = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.enum(["stdout", "stderr"]),
    data: z.string().max(USER_DEVICE_MAX_MESSAGE_BYTES),
  }),
  z.strictObject({ type: z.literal("exit"), code: z.number().int() }),
]);
export const userComputerObservation = z.object({
  frameId: z.string().min(1).max(128),
  capturedAt: z.string().min(1).max(64),
  mimeType: z.enum(["image/png", "image/jpeg"]),
  image: z
    .string()
    .min(1)
    .max(USER_DEVICE_MAX_MESSAGE_BYTES)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  width: z.number().int().positive().max(100_000),
  height: z.number().int().positive().max(100_000),
  activeWindow: z
    .object({ id: z.string().max(128), title: z.string().max(1024).optional() })
    .optional(),
});
export const userComputerActResult = z.object({
  completed: z.number().int().min(0).max(24),
  observation: userComputerObservation.optional(),
});
const refSchema = z.object({
  id: z.string().min(1).max(160),
  botId: z.string().min(1).max(128),
  kind: z.literal("desktop"),
  providerRef: z.string().min(1).max(160),
});
const appId = /^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*)+$/;
const FAILURE = "This computer could not complete the request. Check the result before retrying.";
const safeError = (value: unknown) => {
  if (
    typeof value === "string" &&
    value.length <= 512 &&
    /^(Mac |This Mac|Allow Taskilo|Unlock |Observe |The application|Another bot|Use this Mac|Connect|Reconnect|Computer owner|Unsupported Mac)/.test(
      value,
    )
  )
    return value;
  return FAILURE;
};

/** Native runtime identities never collide with a different server, account, device, Space or bot. */
export function userComputerScope(
  origin: string,
  userId: string,
  deviceId: string,
  request: UserComputerRequest,
  signal: AbortSignal,
): AdapterContext {
  const hash = (parts: string[]) =>
    createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  const owner = [origin, userId, deviceId];
  return {
    userId: hash([...owner, "user"]),
    spaceId: hash([...owner, "space", request.spaceId]),
    botId: hash([...owner, "space", request.spaceId, "bot", request.botId]),
    runId: hash([...owner, "run", request.runId]),
    operationId: "paired-computer",
    traceId: "paired-computer",
    ...(request.method === "screenObserve" || request.method === "screenAct"
      ? { screenApplication: request.app }
      : {}),
    signal,
  };
}
/** CWD convenience is home-relative. Commands retain the logged-in user's OS permissions. */
export function userComputerCwd(home: string, requested?: string): string {
  if (requested?.includes("\0"))
    throw new UserDeviceOperationError("Choose a folder inside your home directory.");
  const normalized =
    requested === "~" || !requested
      ? home
      : requested.startsWith("~/")
        ? path.join(home, requested.slice(2))
        : requested;
  const cwd = path.resolve(home, normalized);
  const relative = path.relative(home, cwd);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new UserDeviceOperationError("Choose a folder inside your home directory.");
  return cwd;
}

/** Uses the same main-process bridge as local Mac control, including grants, takeover and stop. */
export function createUserComputerExecutor(options: {
  bridgeUrl: string;
  bridgeToken: string;
  origin: string;
  userId: string;
  deviceId: string;
  home?: string;
  shell?: string;
  platform?: NodeJS.Platform;
  fetch?: typeof fetch;
}) {
  const origin = userDeviceOrigin(options.origin);
  const bridge = new URL(options.bridgeUrl);
  if (
    !origin ||
    bridge.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(bridge.hostname) ||
    bridge.username ||
    bridge.password ||
    bridge.pathname !== "/" ||
    bridge.search ||
    bridge.hash
  )
    throw new Error("Invalid private computer runtime origin.");
  UserDevicePairResponseSchema.shape.token.parse(options.bridgeToken);
  UserDevicePairResponseSchema.shape.userId.parse(options.userId);
  UserDevicePairResponseSchema.shape.deviceId.parse(options.deviceId);
  if ((options.platform ?? process.platform) !== "darwin")
    throw new Error("Paired native computer access requires macOS.");
  const home = path.resolve(options.home ?? homedir());
  const environment = userComputerEnvironment.parse({
    home,
    shell: options.shell ?? process.env.SHELL ?? "/bin/zsh",
    platform: "darwin",
  });
  const requestFetch = options.fetch ?? fetch;
  const observed = new Map<string, { runId: string; app: string }>();
  const screenWork = new Map<string, Promise<void>>();
  async function screenRequest(
    request: Extract<UserComputerRequest, { method: "screenObserve" | "screenAct" }>,
    ref: ComputerRef,
    context: AdapterContext,
  ): Promise<unknown> {
    const key = JSON.stringify([context.spaceId, context.botId]);
    const previous = screenWork.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Even an aborted waiter remains chained behind its predecessor, so later calls cannot overtake it.
    const tail = previous.then(() => gate);
    screenWork.set(key, tail);
    try {
      await withDesktopAbort(previous, context.signal);
      context.signal.throwIfAborted();
      if (request.method === "screenAct") {
        const prior = observed.get(key);
        if (!prior || prior.runId !== context.runId || prior.app !== request.app)
          throw new UserDeviceOperationError(
            "Observe this application in the current task before sending input.",
          );
      }
      observed.delete(key);
      const actions =
        request.method === "screenObserve"
          ? [{ kind: "focus", application: request.app }]
          : request.actions;
      const result = userComputerActResult.parse(await jsonRpc("act", [ref, { actions }], context));
      context.signal.throwIfAborted();
      if (!result.observation)
        throw new UserDeviceOperationError(
          "Observe the approved application before sending input.",
        );
      observed.set(key, { runId: context.runId!, app: request.app });
      if (observed.size > 128) observed.delete(observed.keys().next().value!);
      return request.method === "screenObserve" ? result.observation : result;
    } finally {
      release();
      void tail.finally(() => {
        if (screenWork.get(key) === tail) screenWork.delete(key);
      });
    }
  }
  async function rpc(method: string, args: unknown[], context: AdapterContext) {
    context.signal.throwIfAborted();
    const { signal, ...scope } = context;
    const response = await requestFetch(new URL("/rpc", bridge), {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      signal,
      headers: {
        authorization: `Bearer ${options.bridgeToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ method, args, context: scope }),
    });
    if (!response.body) throw new UserDeviceOperationError(FAILURE);
    return response;
  }
  async function jsonRpc(
    method: string,
    args: unknown[],
    context: AdapterContext,
  ): Promise<unknown> {
    const response = await rpc(method, args, context);
    const reader = response.body!.getReader();
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    try {
      while (true) {
        context.signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > USER_DEVICE_MAX_MESSAGE_BYTES)
          throw new UserDeviceOperationError("This computer's response is too large.");
        chunks.push(value);
      }
      const body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      );
      if (!response.ok || !body || typeof body !== "object" || !Object.hasOwn(body, "result"))
        throw new UserDeviceOperationError(safeError(body?.error));
      return body.result;
    } finally {
      await bestEffort("user computer executor cancel", reader.cancel());
      reader.releaseLock();
    }
  }
  async function* executeCommand(
    ref: ComputerRef,
    request: Extract<UserComputerRequest, { method: "execute" }>,
    context: AdapterContext,
  ): AsyncIterable<ProcessEvent> {
    if (
      request.command.argv.some((part) => part.includes("\0")) ||
      !request.command.argv[0] ||
      request.command.argv[0].startsWith("-")
    )
      throw new UserDeviceOperationError("Choose a valid command to run on this computer.");
    const cwd = userComputerCwd(home, request.command.cwd);
    // Arguments carry CWD and argv literally; command text is never interpolated into this script.
    const command = {
      argv: [
        "/bin/sh",
        "-c",
        'cd -- "$1" && shift && exec "$@"',
        "taskilo-user-computer",
        cwd,
        ...request.command.argv,
      ],
      timeoutMs: request.command.timeoutMs,
    };
    const response = await rpc("execute", [ref, command], context);
    if (!response.ok || !response.headers.get("content-type")?.startsWith("application/x-ndjson")) {
      await response.body?.cancel();
      throw new UserDeviceOperationError(FAILURE);
    }
    const reader = response.body!.getReader(),
      decoder = new TextDecoder("utf-8", { fatal: true });
    let pending = "",
      exited = false;
    try {
      while (true) {
        context.signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) {
          pending += decoder.decode();
          break;
        }
        pending += decoder.decode(value, { stream: true });
        let newline = pending.indexOf("\n");
        while (newline >= 0) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (Buffer.byteLength(line) > USER_DEVICE_MAX_MESSAGE_BYTES)
            throw new UserDeviceOperationError("This computer's output is too large.");
          const event = userComputerProcessEvent.parse(JSON.parse(line));
          yield event;
          if (event.type === "exit") {
            exited = true;
            return;
          }
          newline = pending.indexOf("\n");
        }
        if (Buffer.byteLength(pending) > USER_DEVICE_MAX_MESSAGE_BYTES)
          throw new UserDeviceOperationError("This computer's output is too large.");
      }
      if (pending || !exited) throw new UserDeviceOperationError(FAILURE);
    } finally {
      await bestEffort("user computer executor cancel", reader.cancel());
      reader.releaseLock();
    }
  }
  return async function* execute(
    raw: UserComputerRequest,
    signal: AbortSignal,
  ): AsyncIterable<unknown> {
    try {
      signal.throwIfAborted();
      const request = userComputerRequest.parse(raw);
      if (
        (request.method === "screenObserve" || request.method === "screenAct") &&
        !appId.test(request.app)
      )
        throw new UserDeviceOperationError(
          "Use the installed application's bundle identifier, such as com.apple.Safari.",
        );
      const context = userComputerScope(origin, options.userId, options.deviceId, request, signal);
      // Provision is deliberately checked for every operation, so cached refs cannot bypass a hold.
      const ref = refSchema.parse(await jsonRpc("provision", [{ botId: context.botId }], context));
      if (ref.botId !== context.botId || ref.providerRef !== ref.id)
        throw new UserDeviceOperationError(FAILURE);
      signal.throwIfAborted();
      switch (request.method) {
        case "provision":
          yield { ready: true };
          return;
        case "environment":
          yield environment;
          return;
        case "execute":
          yield* executeCommand(ref, request, context);
          return;
        case "screenObserve":
        case "screenAct":
          yield await screenRequest(request, ref, context);
          return;
      }
    } catch (error) {
      if (signal.aborted) signal.throwIfAborted();
      if (error instanceof UserDeviceOperationError) throw error;
      throw new UserDeviceOperationError(FAILURE);
    }
  };
}
