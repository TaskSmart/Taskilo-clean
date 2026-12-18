import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserComputerRequest } from "./computers/host/user-device-protocol.js";
import { startDesktopBridge } from "./desktop-bridge.js";
import { MacDesktopDriver } from "./native-desktop.js";
import {
  createUserComputerExecutor,
  userComputerCwd,
  userComputerScope,
} from "./user-computer-executor.js";

const request: UserComputerRequest = {
  method: "environment",
  spaceId: "space",
  botId: "bot",
  runId: "run",
};
const scope = { origin: "https://server.example.test", userId: "owner", deviceId: "device" };
const token = "a".repeat(64);
const signal = () => new AbortController().signal;
const collect = async (source: AsyncIterable<unknown>) => {
  const items = [];
  for await (const item of source) items.push(item);
  return items;
};
const observation = {
  frameId: "frame",
  capturedAt: "2026-11-15T12:00:00Z",
  image: "aW1hZ2U=",
  mimeType: "image/png",
  width: 800,
  height: 600,
};
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
type BridgeBody = {
  method: string;
  context: { botId: string; screenApplication?: string };
  args: [unknown, { actions: unknown[] }];
};
function fake(
  options: {
    respond?: (body: BridgeBody, init?: RequestInit) => Promise<Response>;
    home?: string;
  } = {},
) {
  const calls: Array<BridgeBody> = [];
  const requestFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    if (options.respond) return options.respond(body, init);
    const result =
      body.method === "provision"
        ? {
            id: `desktop-${body.context.botId}`,
            botId: body.context.botId,
            kind: "desktop",
            providerRef: `desktop-${body.context.botId}`,
          }
        : { completed: body.args[1].actions.length, observation };
    return Response.json({ result });
  });
  return {
    calls,
    requestFetch,
    execute: createUserComputerExecutor({
      ...scope,
      bridgeUrl: "http://127.0.0.1:3101",
      bridgeToken: token,
      platform: "darwin",
      home: options.home ?? "/synthetic-home",
      shell: "/bin/zsh",
      fetch: requestFetch,
    }),
  };
}
describe("paired native computer execution", () => {
  it("namespaces every owner, server, device, Space, bot and run identity", () => {
    const current = userComputerScope(
      scope.origin,
      scope.userId,
      scope.deviceId,
      request,
      signal(),
    );
    expect(current).toMatchObject({ operationId: "paired-computer", traceId: "paired-computer" });
    for (const key of ["userId", "spaceId", "botId", "runId"] as const)
      expect(current[key]).toMatch(/^[a-f0-9]{64}$/);
    for (const changed of [
      userComputerScope(
        "https://other.example.test",
        scope.userId,
        scope.deviceId,
        request,
        signal(),
      ),
      userComputerScope(scope.origin, "other", scope.deviceId, request, signal()),
      userComputerScope(scope.origin, scope.userId, "other", request, signal()),
      userComputerScope(
        scope.origin,
        scope.userId,
        scope.deviceId,
        { ...request, spaceId: "other" },
        signal(),
      ),
    ])
      expect(changed.botId).not.toBe(current.botId);
    expect(
      userComputerScope(
        scope.origin,
        scope.userId,
        scope.deviceId,
        { ...request, botId: "other" },
        signal(),
      ).botId,
    ).not.toBe(current.botId);
    expect(
      userComputerScope(
        scope.origin,
        scope.userId,
        scope.deviceId,
        { ...request, runId: "other" },
        signal(),
      ).runId,
    ).not.toBe(current.runId);
  });
  it("returns home/shell only after the bridge grants provision for every call", async () => {
    const f = fake();
    expect(await collect(f.execute(request, signal()))).toEqual([
      { home: "/synthetic-home", shell: "/bin/zsh", platform: "darwin" },
    ]);
    expect(await collect(f.execute({ ...request, method: "provision" }, signal()))).toEqual([
      { ready: true },
    ]);
    expect(f.calls.map((call) => call.method)).toEqual(["provision", "provision"]);
    const [url, options] = f.requestFetch.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:3101/rpc");
    expect(options).toMatchObject({
      redirect: "error",
      credentials: "omit",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(f.calls[0]!.context).not.toHaveProperty("signal");
  });
  it("rejects private-path and identity forgeries before any runtime request", () => {
    for (const bridgeUrl of [
      "https://127.0.0.1:3100",
      "http://localhost:3100",
      "http://10.0.0.1:3100",
      "http://127.0.0.1:3100/path",
      "http://u:p@127.0.0.1:3100",
    ])
      expect(() =>
        createUserComputerExecutor({ ...scope, bridgeUrl, bridgeToken: token, platform: "darwin" }),
      ).toThrow();
    expect(() =>
      createUserComputerExecutor({
        ...scope,
        bridgeUrl: "http://127.0.0.1:3101",
        bridgeToken: token,
        platform: "linux",
      }),
    ).toThrow("macOS");
  });
  it("limits CWD to home descendants without interpolating shell metacharacters", () => {
    expect(userComputerCwd("/synthetic-home")).toBe("/synthetic-home");
    expect(userComputerCwd("/synthetic-home", "~/a b;$()`quote")).toBe(
      "/synthetic-home/a b;$()`quote",
    );
    expect(userComputerCwd("/synthetic-home", "relative/child")).toBe(
      "/synthetic-home/relative/child",
    );
    for (const cwd of ["../outside", "/etc", "/synthetic-home-other", "bad\0path"])
      expect(() => userComputerCwd("/synthetic-home", cwd)).toThrow();
  });
  it("requires exact application bundle identifiers before prompting the bridge", async () => {
    const f = fake();
    await expect(
      collect(f.execute({ ...request, method: "screenObserve", app: "Safari" }, signal())),
    ).rejects.toThrow("bundle identifier");
    expect(f.calls).toEqual([]);
  });
  it("requires this run to observe the same app and never refocuses while sending input", async () => {
    const f = fake();
    const observe = { ...request, method: "screenObserve" as const, app: "com.apple.Safari" };
    const act = {
      ...request,
      method: "screenAct" as const,
      app: "com.apple.Safari",
      actions: [{ kind: "key" as const, key: "A" }],
    };
    await expect(collect(f.execute(act, signal()))).rejects.toThrow("Observe this application");
    expect(await collect(f.execute(observe, signal()))).toEqual([observation]);
    expect(await collect(f.execute(act, signal()))).toEqual([{ completed: 1, observation }]);
    const input = f.calls.at(-1)!;
    expect(input.args[1].actions).toEqual(act.actions);
    expect(input.context.screenApplication).toBe("com.apple.Safari");
    await expect(
      collect(f.execute({ ...act, app: "com.apple.TextEdit" }, signal())),
    ).rejects.toThrow("Observe this application");
    await expect(collect(f.execute({ ...act, runId: "next-run" }, signal()))).rejects.toThrow(
      "Observe this application",
    );
    await collect(f.execute({ ...observe, runId: "next-run" }, signal()));
    await expect(collect(f.execute(act, signal()))).rejects.toThrow("Observe this application");
  });
  it("clears an old window fence when a newer observation fails", async () => {
    let fail = false;
    const f = fake({
      respond: async (body) => {
        if (body.method === "provision")
          return Response.json({
            result: { id: "ref", providerRef: "ref", botId: body.context.botId, kind: "desktop" },
          });
        if (fail) return Response.json({ error: "The application changed." }, { status: 400 });
        return Response.json({ result: { completed: 1, observation } });
      },
    });
    await collect(
      f.execute({ ...request, method: "screenObserve", app: "com.apple.Safari" }, signal()),
    );
    fail = true;
    await expect(
      collect(
        f.execute({ ...request, method: "screenObserve", app: "com.apple.TextEdit" }, signal()),
      ),
    ).rejects.toThrow("application changed");
    await expect(
      collect(
        f.execute(
          {
            ...request,
            method: "screenAct",
            app: "com.apple.Safari",
            actions: [{ kind: "key", key: "A" }],
          },
          signal(),
        ),
      ),
    ).rejects.toThrow("Observe this application");
  });
  it("does not reveal arbitrary runtime errors or malformed responses", async () => {
    for (const response of [
      Response.json({ error: "SECRET synthetic password" }, { status: 400 }),
      Response.json({
        result: { id: "ref", providerRef: "/private/path", botId: "forged", kind: "desktop" },
      }),
      new Response("SECRET raw failure", { status: 500 }),
    ]) {
      const f = fake({ respond: async () => response });
      await expect(collect(f.execute(request, signal()))).rejects.toThrow(
        /^This computer could not complete/,
      );
    }
  });
  it("preserves actionable safe permission refusals", async () => {
    const f = fake({
      respond: async () =>
        Response.json({ error: "Mac runtime access was declined." }, { status: 400 }),
    });
    await expect(collect(f.execute(request, signal()))).rejects.toThrow(
      "Mac runtime access was declined",
    );
  });
  it("propagates abort and refuses responses that arrive after cancellation", async () => {
    const controller = new AbortController();
    let resume!: () => void;
    const f = fake({
      respond: async (_body, init) => {
        expect(init?.signal).toBe(controller.signal);
        const resumeGate = deferred();
        resume = resumeGate.resolve;
        await resumeGate.promise;
        return Response.json({
          result: {
            id: "ref",
            providerRef: "ref",
            botId: userComputerScope(
              scope.origin,
              scope.userId,
              scope.deviceId,
              request,
              controller.signal,
            ).botId,
            kind: "desktop",
          },
        });
      },
    });
    const result = collect(f.execute(request, controller.signal));
    const rejected = expect(result).rejects.toThrow();
    await vi.waitFor(() => expect(resume).toBeDefined());
    controller.abort();
    resume();
    await rejected;
  });

  it("keeps later screen input behind an active observation when a queued observation is cancelled", async () => {
    let release!: () => void;
    let focused = false;
    const f = fake({
      respond: async (body) => {
        if (body.method === "provision")
          return Response.json({
            result: { id: "ref", providerRef: "ref", botId: body.context.botId, kind: "desktop" },
          });
        if (!focused) {
          focused = true;
          const releaseGate = deferred();
          release = releaseGate.resolve;
          await releaseGate.promise;
        }
        return Response.json({ result: { completed: 1, observation } });
      },
    });
    const observing = collect(
      f.execute({ ...request, method: "screenObserve", app: "com.apple.Safari" }, signal()),
    );
    await vi.waitFor(() => expect(release).toBeDefined());
    const controller = new AbortController();
    const queued = collect(
      f.execute(
        { ...request, runId: "other-run", method: "screenObserve", app: "com.apple.Safari" },
        controller.signal,
      ),
    );
    const rejected = expect(queued).rejects.toThrow();
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    await rejected;
    const later = collect(
      f.execute(
        {
          ...request,
          method: "screenAct",
          app: "com.apple.Safari",
          actions: [{ kind: "key", key: "A" }],
        },
        signal(),
      ),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(f.calls.filter((call) => call.method === "act")).toHaveLength(1);
    release();
    await observing;
    expect(await later).toEqual([{ completed: 1, observation }]);
  });
  async function bridgeFixture(allow = true) {
    const root = await mkdtemp(path.join(tmpdir(), "taskilo-user-computer-"));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const home = path.join(root, "user home;$()`quotes");
    await mkdir(home);
    const authorize = vi.fn(async () => allow);
    const native = new MacDesktopDriver({
      helperPath: "/unused",
      platform: "darwin",
      authorize,
      invoke: async () => ({ screenCapture: false, accessibility: false, locked: false }),
    });
    const bridge = await startDesktopBridge({
      token,
      root: path.join(root, "runtime"),
      native,
      authorize,
    });
    cleanups.push(bridge.stop);
    const execute = createUserComputerExecutor({
      ...scope,
      bridgeUrl: `http://127.0.0.1:${bridge.port}`,
      bridgeToken: token,
      home,
      shell: "/bin/sh",
      platform: "darwin",
    });
    return { execute, home, authorize };
  }
  it("runs literal argv in the chosen synthetic home through the actual private bridge", async () => {
    const f = await bridgeFixture();
    const argument = "literal; $(touch SHOULD_NOT_EXIST) `echo no` ' quoted";
    const result = (await collect(
      f.execute(
        {
          ...request,
          method: "execute",
          command: {
            argv: [
              process.execPath,
              "-e",
              "console.log(JSON.stringify({cwd:process.cwd(),args:process.argv.slice(1)}))",
              argument,
            ],
          },
        },
        signal(),
      ),
    )) as Array<{ type: string; data?: string; code?: number }>;
    const stdout = result
      .filter((event) => event.type === "stdout")
      .map((event) => event.data)
      .join("");
    expect(JSON.parse(stdout)).toEqual({ cwd: await realpath(f.home), args: [argument] });
    expect(result.at(-1)).toEqual({ type: "exit", code: 0 });
    expect(f.authorize).toHaveBeenCalledTimes(1);
  });
  it("keeps the bridge's command approval gate in front of environment disclosure", async () => {
    const f = await bridgeFixture(false);
    await expect(collect(f.execute(request, signal()))).rejects.toThrow("declined");
    expect(f.authorize).toHaveBeenCalledTimes(1);
  });
  it("cancels actual running synthetic command work when the transport aborts", async () => {
    const f = await bridgeFixture(),
      controller = new AbortController();
    const iterator = f
      .execute(
        {
          ...request,
          method: "execute",
          command: {
            argv: [process.execPath, "-e", "console.log('started');setInterval(()=>{},1000)"],
          },
        },
        controller.signal,
      )
      [Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({
      done: false,
      value: { type: "stdout", data: "started\n" },
    });
    controller.abort();
    await expect(iterator.next()).rejects.toThrow();
  });
});
