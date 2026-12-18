import type { AgentToolExecutionResult } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { HostComputerRequest } from "../../computers/host/host-computer-protocol.js";
import type { UserDeviceGateway } from "../../computers/host/user-device-protocol.js";

const observation = {
  app: "com.apple.Safari",
  title: "fixture-secret document",
  tree: "fixture-secret tree",
  image: { mimeType: "image/png", data: "c2NyZWVu", width: 800, height: 600 },
};

function fixture(response?: (request: HostComputerRequest) => AsyncIterable<unknown>) {
  const abort = new AbortController();
  const route = {
    userId: "owner",
    deviceId: "device",
    connectionId: "connection",
    address: "http://127.0.0.1:8080",
    name: "Fixture Mac",
    platform: "darwin",
  };
  const request = vi.fn(
    (_owner: string, body: HostComputerRequest, _signal: AbortSignal, _deviceId?: string) =>
      response
        ? response(body)
        : (async function* () {
            switch (body.method) {
              case "provision":
                yield { ready: true };
                return;
              case "environment":
                yield { platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" };
                return;
              case "execute":
                yield { type: "stdout", data: "fixture-secret output" };
                yield { type: "exit", code: 0 };
                return;
              case "screenObserve":
                yield observation;
                return;
              case "screenAct":
                yield { completed: body.actions.length, observation };
                return;
            }
          })(),
  );
  const finish = vi.fn(async (result: unknown) => result);
  const ctx = {
    route,
    owner: "owner" as string | undefined,
    devices: {
      request: request as (
        owner: string,
        body: HostComputerRequest,
        signal: AbortSignal,
        deviceId?: string,
      ) => AsyncIterable<unknown>,
    },
    signal: abort.signal,
    acceptsImages: true,
    background: undefined as ((completion: Promise<unknown>) => void) | undefined,
    finish,
  };
  return { ctx, request, finish, route, abort };
}

function runUserComputerTool(
  f: ReturnType<typeof fixture>["ctx"],
  name: string,
  args: Record<string, unknown>,
) {
  const ctx = {
    deps: {
      userDevices: {
        connected: async (owner: string) => (owner === f.route.userId ? f.route : null),
        request: f.devices.request,
      },
    },
    source: { userComputerOwner: f.owner },
    bot: { id: "bot" },
    runId: "run",
    context: { signal: f.signal },
    secrets: ["fixture-secret"],
    computer: { acceptsImages: f.acceptsImages },
  } as unknown as RunContext;
  const call = {
    name,
    args,
    finish: f.finish,
    observer: { onShellStillRunning: f.background },
  } as unknown as ToolCall;
  if (name === "user_computer_act") return userComputerAct(ctx, call);
  if (name === "user_computer_observe") return userComputerObserve(ctx, call);
  return userComputerShell(ctx, call);
}

async function* values(...items: unknown[]) {
  yield* items;
}

describe("paired-computer run tools", () => {
  it("pins one route through provision, environment and literal execution", async () => {
    const f = fixture();
    const result = await runUserComputerTool(f.ctx, "user_computer_shell", {
      command: "printf '%s' '$(literal)'",
      cwd: "~/Documents",
    });
    expect(f.request.mock.calls.map(([, body]) => body.method)).toEqual([
      "provision",
      "environment",
      "execute",
    ]);
    expect(
      f.request.mock.calls.every(
        ([owner, , , deviceId]) => owner === f.route.userId && deviceId === f.route.deviceId,
      ),
    ).toBe(true);
    const call = f.request.mock.calls[2]![1];
    expect(call).toMatchObject({
      method: "execute",
      botId: "bot",
      runId: "run",
      command: {
        argv: ["/bin/zsh", "-lc", "printf '%s' '$(literal)'"],
        cwd: "/Users/fixture/Documents",
      },
    });
    expect(result).toMatchObject({ code: 0 });
    expect(JSON.stringify(result)).not.toContain("fixture-secret");
  });
  it("ignores a later route replacement", async () => {
    const f = fixture();
    const original = f.ctx.devices!.request;
    f.ctx.devices = {
      request: vi.fn((owner, body, signal, deviceId) => {
        f.ctx.route = { ...f.route, deviceId: "replacement", connectionId: "replacement" };
        return original(owner, body, signal, deviceId);
      }),
    };
    await runUserComputerTool(f.ctx, "user_computer_shell", { command: "pwd" });
    expect(
      f.request.mock.calls.every(
        ([owner, , , deviceId]) => owner === f.route.userId && deviceId === f.route.deviceId,
      ),
    ).toBe(true);
  });
  it.each([undefined, "another-owner"])(
    "never dispatches for an ineligible owner %o",
    async (owner) => {
      const f = fixture();
      f.ctx.owner = owner;
      expect(
        await runUserComputerTool(f.ctx, "user_computer_shell", { command: "pwd" }),
      ).toHaveProperty("error");
      expect(f.request).not.toHaveBeenCalled();
    },
  );
  it("does not dispatch an invalid request", async () => {
    const f = fixture();
    await runUserComputerTool(f.ctx, "user_computer_act", {
      app: "Safari",
      actions: [{ kind: "focus", application: "other" }],
    });
    expect(f.request).not.toHaveBeenCalled();
  });
  it("leaves a lost command result uncompleted and never retries", async () => {
    const f = fixture((body) =>
      body.method === "provision"
        ? values({ ready: true })
        : body.method === "environment"
          ? values({ platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" })
          : (async function* () {
              yield { type: "stdout", data: "partial fixture-secret" };
              throw new Error("private fixture-secret error");
            })(),
    );
    await expect(
      runUserComputerTool(f.ctx, "user_computer_shell", { command: "pwd" }),
    ).rejects.toThrow("Check the result before retrying");
    expect(f.finish).not.toHaveBeenCalled();
    expect(f.request).toHaveBeenCalledTimes(3);
  });
  it("refuses a stream that ends without a process exit", async () => {
    const f = fixture((body) =>
      body.method === "provision"
        ? values({ ready: true })
        : body.method === "environment"
          ? values({ platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" })
          : values({ type: "stdout", data: "partial" }),
    );
    await expect(
      runUserComputerTool(f.ctx, "user_computer_shell", { command: "pwd" }),
    ).rejects.toThrow("Check the result");
    expect(f.finish).not.toHaveBeenCalled();
  });
  it("checks cancellation before every stage", async () => {
    const f = fixture();
    f.ctx.devices = {
      request: vi.fn((_route, body) => {
        f.abort.abort();
        return values(body.method === "provision" ? { ready: true } : {});
      }),
    };
    await expect(
      runUserComputerTool(f.ctx, "user_computer_shell", { command: "pwd" }),
    ).rejects.toThrow();
    expect(f.ctx.devices.request).toHaveBeenCalledTimes(1);
    expect(f.finish).not.toHaveBeenCalled();
  });
  it("bounds output while waiting for a real exit", async () => {
    const f = fixture((body) =>
      body.method === "provision"
        ? values({ ready: true })
        : body.method === "environment"
          ? values({ platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" })
          : values(
              { type: "stdout", data: "x".repeat(2 * 1024 * 1024) },
              { type: "exit", code: 7 },
            ),
    );
    const result = (await runUserComputerTool(f.ctx, "user_computer_shell", {
      command: "pwd",
    })) as {
      stdout: string;
      stderr: string;
      code: number;
    };
    expect(result.stdout).toHaveLength(1024 * 1024);
    expect(result.stderr).toContain("truncated");
    expect(result.code).toBe(7);
  });
  it.each(["user_computer_observe", "user_computer_act"])(
    "stores only redacted metadata for %s",
    async (name) => {
      const f = fixture();
      const args =
        name === "user_computer_observe"
          ? { app: "com.apple.Safari" }
          : { app: "com.apple.Safari", actions: [{ kind: "key", key: "Return" }] };
      const result = (await runUserComputerTool(f.ctx, name, args)) as AgentToolExecutionResult;
      expect(result.content).toContainEqual({
        type: "image",
        data: observation.image.data,
        mimeType: "image/png",
      });
      expect(JSON.stringify(result.details)).not.toContain(observation.image.data);
      expect(JSON.stringify(result.details)).not.toContain("fixture-secret");
      expect(result.details).toMatchObject({ app: "com.apple.Safari", width: 800, height: 600 });
      expect(
        f.request.mock.calls.every(
          ([owner, , , deviceId]) => owner === f.route.userId && deviceId === f.route.deviceId,
        ),
      ).toBe(true);
    },
  );
  it("does not send images to a runtime without vision", async () => {
    const f = fixture();
    f.ctx.acceptsImages = false;
    const result = (await runUserComputerTool(f.ctx, "user_computer_observe", {
      app: "com.apple.Safari",
    })) as AgentToolExecutionResult;
    expect(result.content.every((item) => item.type === "text")).toBe(true);
  });
  it("rejects an impossible action count without completing the effect", async () => {
    const f = fixture((body) =>
      body.method === "provision" ? values({ ready: true }) : values({ completed: 2, observation }),
    );
    await expect(
      runUserComputerTool(f.ctx, "user_computer_act", {
        app: "com.apple.Safari",
        actions: [{ kind: "key", key: "Return" }],
      }),
    ).rejects.toThrow("Check the result");
    expect(f.finish).not.toHaveBeenCalled();
  });
  it.each([
    { command: {} },
    { command: "pwd", userComputerAllowance: true },
    { command: "x".repeat(3001) },
  ])("rejects coerced or hidden shell arguments %o", (args) => {
    expect(() => shellArgs.parse(args)).toThrow();
  });
  it("contains working directories to the user's home", () => {
    expect(
      userComputerCwd({ home: "/Users/fixture", shell: "/bin/zsh", platform: "darwin" }, undefined),
    ).toBe("/Users/fixture");
    expect(
      userComputerCwd(
        { home: "/Users/fixture", shell: "/bin/zsh", platform: "darwin" },
        "~/Documents",
      ),
    ).toBe("/Users/fixture/Documents");
    expect(() =>
      userComputerCwd(
        { home: "/Users/fixture", shell: "/bin/zsh", platform: "darwin" },
        "../other",
      ),
    ).toThrow();
  });
});

describe("live paired shell completion", () => {
  it.each([false, true])("tracks a live command without replaying it (lost=%s)", async (lost) => {
    vi.useFakeTimers();
    let release!: () => void;
    const waitDeferred = deferred<void>();
    release = waitDeferred.resolve;
    const wait = waitDeferred.promise;
    try {
      const f = fixture((body) =>
        body.method === "provision"
          ? values({ ready: true })
          : body.method === "environment"
            ? values({ platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" })
            : (async function* () {
                yield { type: "stdout", data: "fixture-secret code" };
                await wait;
                if (lost) throw new Error("private error");
                yield { type: "exit", code: 0 };
              })(),
      );
      let completion: Promise<unknown> | undefined;
      f.ctx.background = (value) => {
        completion = value;
      };
      const result = runUserComputerTool(f.ctx, "user_computer_shell", {
        command: "printf fixture",
      });
      await vi.advanceTimersByTimeAsync(10000);
      expect(await result).toMatchObject({ running: true, code: null });
      expect(completion).toBeDefined();
      release();
      if (lost) await expect(completion).rejects.toThrow("Check the result");
      else {
        expect(await completion).toMatchObject({ code: 0 });
        expect(JSON.stringify(await completion)).not.toContain("fixture-secret");
      }
      expect(f.request.mock.calls.filter(([, body]) => body.method === "execute")).toHaveLength(1);
    } finally {
      release();
      vi.useRealTimers();
    }
  });
});

import type { RunContext } from "../assembly/run-context.js";

import type { ToolCall } from "./run-tool-gate.js";

import {
  shellArgs,
  userComputerAct,
  userComputerCwd,
  userComputerGate,
  userComputerList,
  userComputerObserve,
  userComputerOwner,
  userComputerShell,
} from "./run-tools-user-computer.js";

const environment = { platform: "darwin", home: "/Users/fake", shell: "/bin/zsh" };

function setup(execute: (signal: AbortSignal) => AsyncIterable<unknown>, secrets: string[] = []) {
  const controller = new AbortController();
  const requests: HostComputerRequest[] = [];
  const signals: AbortSignal[] = [];
  const deviceIds: (string | undefined)[] = [];
  const gateway: UserDeviceGateway = {
    list: async () => [],
    connected: async () => ({ deviceId: "device-1", name: "Laptop", platform: "darwin" }),
    pairedSince: async () => new Date(0),
    async *request<T>(
      _userId: string,
      request: HostComputerRequest,
      signal: AbortSignal,
      deviceId?: string,
    ) {
      requests.push(request);
      deviceIds.push(deviceId);
      signals.push(signal);
      if (request.method === "provision") yield {} as T;
      else if (request.method === "environment") yield environment as T;
      else yield* execute(signal) as AsyncIterable<T>;
    },
  };
  const ctx = {
    deps: { userDevices: gateway },
    bot: { id: "bot-1" },
    runId: "run-1",
    source: { userComputerOwner: "user-1" },
    context: { signal: controller.signal },
    secrets,
  } as unknown as RunContext;
  const onShellStillRunning = vi.fn();
  const call = (args: Record<string, unknown>) =>
    ({
      name: "user_computer_shell",
      args,
      observer: { onShellStillRunning },
      finish: async (result: unknown) => result,
    }) as unknown as ToolCall;
  return { ctx, call, controller, requests, signals, deviceIds, onShellStillRunning };
}

describe("userComputerGate", () => {
  it("finds an app approved before hundreds of later screen actions", async () => {
    const effects = [
      ...Array.from({ length: 450 }, (_, index) => ({
        id: `e${450 - index}`,
        app: "com.apple.TextEdit",
      })),
      { id: "e0", app: "com.apple.mail" },
    ].map(({ id, app }) => ({ id, request: { app } }));
    const findMany = vi.fn(
      async ({
        take,
        cursor,
      }: {
        take: number;
        cursor?: {
          id: string;
        };
      }) => {
        const start = cursor ? effects.findIndex((effect) => effect.id === cursor.id) + 1 : 0;
        return effects.slice(start, start + take);
      },
    );
    const ctx = {
      deps: {
        userDevices: { pairedSince: async () => new Date(0) },
        prisma: { externalEffect: { findMany } },
      },
      run: { spaceId: "space-1", userId: "user-1" },
    } as unknown as RunContext;
    await expect(
      userComputerGate(ctx, false, "user_computer_observe", { app: "com.apple.mail" }, "ask"),
    ).resolves.toBe("allow");
    expect(findMany).toHaveBeenCalledTimes(3);
    await expect(
      userComputerGate(ctx, false, "user_computer_observe", { app: "com.apple.Notes" }, "ask"),
    ).resolves.toBe("ask");
  });
});

describe("userComputerOwner", () => {
  const own = {
    trigger: "user",
    sourceRole: "user",
    messagingChannelRun: false,
    runUserId: "user-1",
    botUserId: "user-1",
    ownerComputerRoutine: false,
  };
  const ownRoutine = {
    ...own,
    trigger: "routine",
    sourceRole: undefined,
    ownerComputerRoutine: true,
  };
  it("is the bot owner when their own message or a routine they let use it started the run", () => {
    expect(userComputerOwner(own)).toBe("user-1");
    expect(userComputerOwner({ ...own, trigger: "follow_up" })).toBe("user-1");
    expect(userComputerOwner(ownRoutine)).toBe("user-1");
  });
  it.each([
    { ownerComputerRoutine: false },
    { runUserId: "user-2" },
    { botUserId: "user-2" },
    { messagingChannelRun: true },
  ])("is nobody for a routine run with %o", (change) => {
    expect(userComputerOwner({ ...ownRoutine, ...change })).toBeUndefined();
  });
  it.each([
    { trigger: "routine" },
    // Only a routine run counts, never an event run that claims the routine's permission.
    { trigger: "webhook", ownerComputerRoutine: true },
    { trigger: "webhook" },
    { trigger: "messaging" },
    { trigger: "call_end" },
    { sourceRole: "bot" },
    { sourceRole: undefined },
    { messagingChannelRun: true },
    { runUserId: "user-2" },
  ])("is nobody for %o", (change) => {
    expect(userComputerOwner({ ...own, ...change })).toBeUndefined();
  });
});

describe("userComputerCwd", () => {
  it("defaults to home and resolves relative and ~ paths against it", () => {
    expect(userComputerCwd(environment, undefined)).toBe("/Users/fake");
    expect(userComputerCwd(environment, "~")).toBe("/Users/fake");
    expect(userComputerCwd(environment, "~/code")).toBe("/Users/fake/code");
    expect(userComputerCwd(environment, "code")).toBe("/Users/fake/code");
    expect(userComputerCwd(environment, "/Users/fake/code")).toBe("/Users/fake/code");
    expect(userComputerCwd(environment, "..cache")).toBe("/Users/fake/..cache");
    expect(() => userComputerCwd(environment, "/tmp")).toThrow("inside the user's home folder");
    expect(() => userComputerCwd(environment, "../other")).toThrow("inside the user's home folder");
    expect(
      userComputerCwd({ platform: "win32", home: "C:\\Users\\fake", shell: "pwsh" }, "code"),
    ).toBe("C:\\Users\\fake\\code");
  });
});

describe("userComputerShell", () => {
  it("streams the command's redacted output from the user's shell", async () => {
    const { ctx, call, requests, deviceIds } = setup(
      async function* () {
        yield { type: "stdout", data: "token=sk-fake-secret\n" };
        yield { type: "stderr", data: "warning\n" };
        yield { type: "exit", code: 2 };
      },
      ["sk-fake-secret"],
    );
    const result = (await userComputerShell(ctx, call({ command: "cat .env", cwd: "app" }))) as {
      stdout: string;
      stderr: string;
      code: number;
    };
    expect(result.stdout).not.toContain("sk-fake-secret");
    expect(result).toMatchObject({ stderr: "warning\n", code: 2 });
    expect(deviceIds).toEqual(["device-1", "device-1", "device-1"]);
    expect(requests).toEqual([
      { method: "provision", botId: "bot-1", runId: "run-1" },
      { method: "environment", botId: "bot-1", runId: "run-1" },
      {
        method: "execute",
        botId: "bot-1",
        runId: "run-1",
        command: expect.objectContaining({
          argv: ["/bin/zsh", "-lc", "cat .env"],
          cwd: "/Users/fake/app",
        }),
      },
    ]);
  });
  it("returns a quiet sign-in prompt early and keeps collecting its output", async () => {
    const exited = deferred();
    vi.useFakeTimers();
    try {
      const { ctx, call, onShellStillRunning } = setup(async function* () {
        yield { type: "stdout", data: "Enter code ABCD-1234 at https://example.com/device\n" };
        await exited.promise;
        yield { type: "exit", code: 0 };
      });
      const pending = userComputerShell(ctx, call({ command: "gh auth login" }));
      await vi.advanceTimersByTimeAsync(1500);
      expect(await pending).toMatchObject({
        stdout: "Enter code ABCD-1234 at https://example.com/device\n",
        running: true,
      });
      expect(onShellStillRunning).toHaveBeenCalledOnce();
      exited.resolve();
      await expect(onShellStillRunning.mock.calls[0]![0]).resolves.toMatchObject({ code: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
  it("reports a device that drops mid-command as an error result", async () => {
    const { ctx, call } = setup(async function* () {
      yield* [];
      throw new Error("Device disconnected");
    });
    expect(await userComputerShell(ctx, call({ command: "ls" }))).toEqual({
      error: "The user's computer did not finish the command: Device disconnected",
    });
  });
  it("passes the run's abort to the device and rethrows it", async () => {
    const { ctx, call, controller, signals } = setup(async function* (signal) {
      yield* [];
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      throw new Error("aborted");
    });
    const pending = userComputerShell(ctx, call({ command: "sleep 100" }));
    await vi.waitFor(() => expect(signals).toHaveLength(3));
    controller.abort();
    await expect(pending).rejects.toThrow("aborted");
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});

describe("explicit computer targeting", () => {
  it("pins every shell request to the selected computer", async () => {
    const { ctx, call, deviceIds } = setup(async function* () {
      yield { type: "exit", code: 0 };
    });
    const connected = vi.fn(async (_owner: string, id?: string) => ({
      deviceId: id ?? "device-1",
      name: "Desk PC",
      platform: "linux",
    }));
    ctx.deps.userDevices!.connected = connected;
    await userComputerShell(ctx, call({ command: "pwd", computerId: "device-2" }));
    expect(connected).toHaveBeenCalledWith("user-1", "device-2");
    expect(deviceIds).toEqual(["device-2", "device-2", "device-2"]);
  });
  it.each([userComputerObserve, userComputerAct])(
    "pins screen requests to the selected computer",
    async (tool) => {
      const { ctx, call, deviceIds } = setup(async function* () {
        yield { app: "Notes", tree: "Window", completed: 1 };
      });
      ctx.computer = { acceptsImages: false } as RunContext["computer"];
      ctx.deps.userDevices!.connected = vi.fn(async (_owner, id) => ({
        deviceId: id!,
        name: "Desk PC",
        platform: "darwin",
      }));
      await tool(
        ctx,
        call({ app: "Notes", actions: [{ kind: "wait", ms: 1 }], computerId: "device-2" }),
      );
      expect(deviceIds).toEqual(["device-2"]);
    },
  );
  it.each([userComputerShell, userComputerObserve, userComputerAct])(
    "refuses unavailable targets without requests",
    async (tool) => {
      const { ctx, call, requests } = setup(async function* () {});
      ctx.deps.userDevices!.connected = vi.fn(async () => null);
      const result = await tool(
        ctx,
        call({
          command: "pwd",
          app: "Notes",
          actions: [{ kind: "wait", ms: 1 }],
          computerId: "missing",
        }),
      );
      expect(result).toMatchObject({ error: expect.stringContaining("selected computer") });
      expect(requests).toEqual([]);
    },
  );
  it.each(["", null, 42])(
    "rejects malformed ids (%s) instead of using the default",
    async (computerId) => {
      const { ctx, call, requests } = setup(async function* () {});
      expect(await userComputerShell(ctx, call({ command: "pwd", computerId }))).toMatchObject({
        error: expect.stringContaining("computerId"),
      });
      expect(requests).toEqual([]);
    },
  );
  it("lists only the owner's connected computers, with the omitted-id binding", async () => {
    const { ctx, call } = setup(async function* () {});
    ctx.deps.userDevices!.list = vi.fn(async () => [
      { deviceId: "d1", name: "Laptop", connected: true, bound: false },
      { deviceId: "d2", name: "Desk PC", connected: true, bound: true },
      { deviceId: "d3", name: "Offline PC", connected: false },
    ]);
    expect(await userComputerList(ctx, call({}))).toEqual({
      computers: [
        { computerId: "d1", name: "Laptop", bound: false },
        { computerId: "d2", name: "Desk PC", bound: true },
      ],
    });
    expect(ctx.deps.userDevices!.list).toHaveBeenCalledWith("user-1");
    ctx.source.userComputerOwner = undefined;
    expect(await userComputerList(ctx, call({}))).toHaveProperty("error");
  });
});
