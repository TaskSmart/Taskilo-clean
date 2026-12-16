import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LocalAgentHostCommand, LocalAgentRunScope } from "@rakazo/contracts/local-agent";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it } from "vitest";
import { LocalAgentHostBridge, prepareIsolatedCodexHome, redactLocalAgentText } from "./bridge.js";
import {
  executableCandidates,
  hostExecutableCandidates,
  LocalAgentDiscovery,
  probeAuthentication,
  resolveExecutable,
} from "./discovery.js";
import { createFolderGrant, validateFolderGrant } from "./folders.js";
import { localAgentEnvironment, runHostProcess, terminationCommand } from "./process.js";
import { assertIsolatedCodexConfiguration, buildInvocation } from "./runtimes.js";
import { RuntimeStream } from "./streams.js";

const roots: string[] = [];
const bridges: LocalAgentHostBridge[] = [];
afterEach(async () => {
  await Promise.all(bridges.splice(0).map((bridge) => bridge.shutdown()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
const session = "550e8400-e29b-41d4-a716-446655440000";
const scope: LocalAgentRunScope = {
  accountId: "account",
  workspaceId: "workspace",
  botId: "bot",
  conversationId: "conversation",
  hostId: "host",
  runtimeId: "codex",
  folderGrantId: "folder",
  runId: "run",
};
function command(
  runtime: "codex" | "claude",
  prompt: string,
  runId = "run",
  nativeSessionId: string | null = null,
): LocalAgentHostCommand {
  return {
    protocolVersion: 1,
    deviceId: "host",
    runId,
    sequence: 1,
    timestamp: new Date().toISOString(),
    type: "run.start",
    payload: {
      scope: { ...scope, runtimeId: runtime, runId },
      prompt,
      policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
      nativeSessionId,
    },
  };
}
async function fixture(runtime: "codex" | "claude" = "codex", source?: string) {
  const root = await mkdtemp(path.join(tmpdir(), "taskilo-cli-"));
  roots.push(root);
  const binary = path.join(root, runtime);
  const content =
    source ?? (await readFile(new URL("./fixtures/fake-cli.cjs", import.meta.url), "utf8"));
  await writeFile(binary, `#!${process.execPath}\n${content}`, { mode: 0o700 });
  const grant = await createFolderGrant("folder", root);
  const sourceCodexHome = path.join(root, "source-codex");
  const codexHome = path.join(root, "taskilo-codex");
  await mkdir(sourceCodexHome, { recursive: true });
  await writeFile(path.join(sourceCodexHome, "auth.json"), "{}");
  const env = {
    ...process.env,
    CODEX_HOME: sourceCodexHome,
    FIXTURE_SECRET: "must-not-reach-agent",
  };
  const approval = deferred<void>();
  const bridge = new LocalAgentHostBridge({
    onEvent(event) {
      if (event.type === "approval.requested") approval.resolve();
    },
    hostId: "host",
    accountId: "account",
    workspaceId: "workspace",
    env,
    codexHome,
    pinnedExecutables: { [runtime]: binary },
    resolveGrant: async () => grant,
  });
  bridges.push(bridge);
  return { root, binary, grant, env, codexHome, bridge, approvalRequested: approval.promise };
}

async function startApproval(runtime: "codex" | "claude") {
  const { bridge, approvalRequested } = await fixture(runtime);
  const running = bridge.handle(command(runtime, "approval"));
  await Promise.race([approvalRequested, running]);
  const request = bridge.eventsAfter("run", 0).find((event) => event.type === "approval.requested");
  if (request?.type !== "approval.requested")
    throw new Error("Run ended before asking for approval");
  return { bridge, running, request };
}

describe("host discovery and launch policy", () => {
  it("isolates Codex state while reusing only the CLI authentication file", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "taskilo-codex-home-"));
    roots.push(root);
    const source = path.join(root, "source");
    const destination = path.join(root, "taskilo");
    await mkdir(source);
    await writeFile(path.join(source, "auth.json"), "{}");
    await writeFile(path.join(source, "config.toml"), "unknown = true");

    await expect(prepareIsolatedCodexHome(destination, { CODEX_HOME: source })).resolves.toBe(
      destination,
    );
    expect(await readdir(destination)).toEqual(["auth.json"]);
    expect(await realpath(path.join(destination, "auth.json"))).toBe(
      await realpath(path.join(source, "auth.json")),
    );
  });

  it("searches absolute effective PATH before GUI tool locations and ignores relative entries", () => {
    expect(
      executableCandidates("codex", "darwin", {
        PATH: ".::/custom:/usr/bin",
        HOME: "/Users/test",
      }).slice(0, 2),
    ).toEqual(["/custom/codex", "/usr/bin/codex"]);
    expect(executableCandidates("claude", "linux", { HOME: "/home/test" })).toContain(
      "/home/test/.local/bin/claude",
    );
    expect(executableCandidates("codex", "darwin", {})).toContain("/opt/homebrew/bin/codex");
    const windows = executableCandidates("claude", "win32", {
      Path: '"C:\\Tools";.',
      APPDATA: "C:\\Profile\\AppData\\Roaming",
    });
    expect(windows.slice(0, 3)).toEqual([
      "C:\\Tools\\claude.exe",
      "C:\\Tools\\claude.cmd",
      "C:\\Tools\\claude.ps1",
    ]);
    expect(windows).toContain("C:\\Profile\\AppData\\Roaming\\npm\\claude.cmd");
    expect(executableCandidates("codex", "linux", { PATH: "/bin" }, "relative")).toEqual([]);
  });

  it("uses a narrow environment and constructs a trusted Windows tree-kill argv", () => {
    const env = localAgentEnvironment(
      {
        HOME: "/home/test",
        PATH: "/evil",
        OPENAI_API_KEY: "secret",
        NODE_OPTIONS: "--require evil",
        FIXTURE_SECRET: "secret",
      },
      "/usr/bin/codex",
    );
    expect(env).not.toHaveProperty("OPENAI_API_KEY");
    expect(env).not.toHaveProperty("NODE_OPTIONS");
    expect(env).not.toHaveProperty("FIXTURE_SECRET");
    expect(env.PATH).not.toContain("/evil");
    expect(terminationCommand(123, "C:\\Windows")).toEqual({
      command: "C:\\Windows\\System32\\taskkill.exe",
      args: ["/PID", "123", "/T", "/F"],
    });
    expect(() => terminationCommand(-1, "C:\\Windows")).toThrow();
  });

  it.skipIf(process.platform === "win32")(
    "resolves symlinks, invalidates cached metadata, and never falls back from a pin",
    async () => {
      const { root, binary, env } = await fixture();
      const link = path.join(root, "pinned");
      await symlink(binary, link);
      const discovery = new LocalAgentDiscovery(env);
      const first = await discovery.detect("codex", { pinnedPath: link });
      expect(first.status).toBe("ready");
      expect(first.authentication).toBe("authenticated");
      expect(first.executable?.realPath).toBe(await realpath(binary));
      await writeFile(binary, `#!${process.execPath}\nconsole.log('different tool 1.0.0');`);
      expect((await discovery.detect("codex", { pinnedPath: link })).status).toBe("incompatible");
      await rm(binary);
      expect((await discovery.detect("codex", { pinnedPath: link })).status).toBe("missing");
    },
  );

  it.skipIf(process.platform === "win32")(
    "finds versioned GUI toolchains without running a shell and preserves pins",
    async () => {
      const { root } = await fixture();
      await mkdir(path.join(root, ".nvm", "versions", "node", "v22.1.0"), { recursive: true });
      expect(await hostExecutableCandidates("codex", "darwin", { HOME: root })).toContain(
        path.join(root, ".nvm", "versions", "node", "v22.1.0", "bin", "codex"),
      );
      expect(
        await hostExecutableCandidates("codex", "darwin", { HOME: root }, "/pinned/codex"),
      ).toEqual(["/pinned/codex"]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "runs a known POSIX npm launcher with the Node binary beside its public shim",
    async () => {
      const root = await mkdtemp(path.join(tmpdir(), "taskilo-posix-node-launcher-"));
      roots.push(root);
      const bin = path.join(root, "bin");
      const entry = path.join(root, "lib", "node_modules", "@openai", "codex", "bin", "codex.js");
      await mkdir(path.dirname(entry), { recursive: true });
      await mkdir(bin, { recursive: true });
      await writeFile(entry, "#!/usr/bin/env node\nconsole.log('codex-cli 1.2.3');\n", {
        mode: 0o700,
      });
      await symlink(entry, path.join(bin, "codex"));
      await symlink(process.execPath, path.join(bin, "node"));

      const executable = await resolveExecutable(
        path.join(bin, "codex"),
        "codex",
        process.platform,
        process.env,
      );
      expect(executable.command).toBe(await realpath(path.join(bin, "node")));
      expect(executable.prefixArgs).toEqual([await realpath(entry)]);
      const result = await runHostProcess({
        command: executable.command,
        args: [...executable.prefixArgs, "--version"],
        cwd: root,
        env: localAgentEnvironment(process.env, executable.command),
        timeoutMs: 1_000,
        onLine: () => undefined,
      });
      expect(result.code).toBe(0);
      expect(result.failure).toBeUndefined();
    },
  );

  it.skipIf(process.platform === "win32")(
    "distinguishes nonexecutable files, missing auth support, and bounded version probes",
    async () => {
      const { binary, env } = await fixture();
      await chmod(binary, 0o600);
      const discovery = new LocalAgentDiscovery(env);
      expect((await discovery.detect("codex", { pinnedPath: binary })).status).toBe(
        "not_executable",
      );
      await chmod(binary, 0o700);
      await writeFile(
        binary,
        `#!${process.execPath}\nconsole.log('unrecognized command');process.exitCode=1;`,
      );
      const executable = await resolveExecutable(binary, "codex", process.platform, env);
      expect(await probeAuthentication("codex", executable, env)).toBe("unknown");
      const result = await runHostProcess({
        command: binary,
        args: [],
        cwd: path.dirname(binary),
        env: {},
        timeoutMs: 2_000,
        input: "",
      });
      expect(result.code).toBe(1);
    },
  );

  it.skipIf(process.platform === "win32")(
    "rejects replaced folder identities and broad grants",
    async () => {
      const { root, grant } = await fixture();
      await expect(createFolderGrant("root", path.parse(root).root)).rejects.toThrow();
      await expect(validateFolderGrant({ ...grant, inode: grant.inode + 1 })).rejects.toThrow();
      const link = path.join(root, "link");
      await symlink(root, link);
      expect((await createFolderGrant("link", link)).canonicalPath).toBe(await realpath(root));
    },
  );
});

describe.skipIf(process.platform === "win32")("offline host runtime integration", () => {
  for (const runtime of ["codex", "claude"] as const) {
    it(`${runtime}: rechecks authentication despite a successful detection cache`, async () => {
      const { bridge, root } = await fixture(runtime);
      expect((await bridge.detect(runtime)).authentication).toBe("authenticated");
      await writeFile(path.join(root, "signed-out"), "");
      await bridge.handle(command(runtime, "must not launch"));
      expect(bridge.eventsAfter("run", 0)).toHaveLength(1);
      expect(bridge.eventsAfter("run", 0)[0]).toMatchObject({
        type: "run.failed",
        payload: { code: "authentication_required" },
      });
    });
    it(`${runtime}: streams, isolates argv/environment, and resumes the explicit native session`, async () => {
      const { root, binary, grant, env, codexHome } = await fixture(runtime);
      const sessions: string[] = [];
      const diagnostics: string[] = [];
      const bridge = new LocalAgentHostBridge({
        hostId: "host",
        accountId: "account",
        workspaceId: "workspace",
        env,
        codexHome,
        pinnedExecutables: { [runtime]: binary },
        resolveGrant: async () => grant,
        onSession: (_scope, value) => sessions.push(value),
        onDiagnostic: (_id, _stream, line) => diagnostics.push(line),
      });
      bridges.push(bridge);
      const prompt = 'spaces 🌍 $(touch NEVER) ; `echo shell` "quotes"';
      await bridge.handle(command(runtime, prompt));
      const events = bridge.eventsAfter("run", 0);
      expect(events.at(-1)?.type).toBe("run.completed");
      expect(events.map((event) => event.sequence)).toEqual(events.map((_event, i) => i + 1));
      const completed = events.find((event) => event.type === "assistant.completed");
      expect(completed?.type).toBe("assistant.completed");
      if (completed?.type === "assistant.completed") {
        const answer = JSON.parse(completed.payload.text);
        expect(answer.prompt).toBe(prompt);
        expect(answer.leaked).toBeNull();
        expect(answer.args).not.toContain(prompt);
        expect(answer.args.join(" ")).not.toContain("bypassPermissions");
      }
      expect(sessions).toEqual([session]);
      expect(diagnostics.join()).not.toContain("fake-secret-value");
      await expect(readFile(path.join(root, "NEVER"))).rejects.toThrow();
      await bridge.handle(command(runtime, "second turn", "second", session));
      const second = bridge
        .eventsAfter("second", 0)
        .find((event) => event.type === "assistant.completed");
      if (second?.type !== "assistant.completed") throw new Error("Missing resumed output");
      const resumed = JSON.parse(second.payload.text) as { args?: string[]; resumed?: boolean };
      if (runtime === "codex") expect(resumed.resumed).toBe(true);
      else expect(resumed.args).toContain(session);
      if (runtime === "claude") {
        const delta = events.find((event) => event.type === "assistant.delta");
        if (delta?.type === "assistant.delta") expect(delta.payload.text).toBe("hello 🌍");
        else throw new Error("Missing partial text");
      }
      await expect(bridge.handle(command(runtime, "replay"))).rejects.toThrow();
      bridge.acknowledge("run", events.at(-1)?.sequence ?? 0);
      expect(bridge.eventsAfter("run", 0)).toEqual([]);
    });

    it(`${runtime}: waits for and applies a Taskilo approval decision`, async () => {
      const { bridge, running, request } = await startApproval(runtime);
      expect(request.payload.action).toBe("shell");
      await bridge.handle({
        protocolVersion: 1,
        deviceId: "host",
        runId: "run",
        sequence: 2,
        timestamp: new Date().toISOString(),
        type: "approval.resolve",
        payload: {
          scope: { ...scope, runtimeId: runtime },
          approvalId: request.payload.approvalId,
          decision: "allow",
          actorId: "account",
        },
      });
      await running;
      const events = bridge.eventsAfter("run", 0);
      expect(events.some((event) => event.type === "approval.resolved")).toBe(true);
      expect(events.at(-1)?.type).toBe("run.completed");
      if (runtime === "claude") {
        const answer = events.find((event) => event.type === "assistant.completed");
        if (answer?.type !== "assistant.completed") throw new Error("Missing approval answer");
        expect(answer.payload.text).toContain('"behavior":"allow"');
      } else {
        expect(events).toContainEqual(
          expect.objectContaining({
            type: "tool.completed",
            payload: expect.objectContaining({ outcome: "succeeded" }),
          }),
        );
      }
    });

    it(`${runtime}: keeps a denied Taskilo approval denied`, async () => {
      const { bridge, running, request } = await startApproval(runtime);
      await bridge.handle({
        protocolVersion: 1,
        deviceId: "host",
        runId: "run",
        sequence: 2,
        timestamp: new Date().toISOString(),
        type: "approval.resolve",
        payload: {
          scope: { ...scope, runtimeId: runtime },
          approvalId: request.payload.approvalId,
          decision: "deny",
          actorId: "account",
        },
      });
      await running;
      const events = bridge.eventsAfter("run", 0);
      expect(events).toContainEqual(
        expect.objectContaining({
          type: "approval.resolved",
          payload: expect.objectContaining({ decision: "deny" }),
        }),
      );
      if (runtime === "claude") {
        const answer = events.find((event) => event.type === "assistant.completed");
        if (answer?.type !== "assistant.completed") throw new Error("Missing approval answer");
        expect(answer.payload.text).toContain('"behavior":"deny"');
      } else {
        expect(events).toContainEqual(
          expect.objectContaining({
            type: "tool.completed",
            payload: expect.objectContaining({ outcome: "denied" }),
          }),
        );
      }
    });

    const failures: ReadonlyArray<readonly [string, string]> = [
      ["malformed", "protocol_error"],
      ["crash", "cli_error"],
      ["oversized", "output_limit"],
      ["session_missing", "session_missing"],
      ["flood", "output_limit"],
    ];
    for (const [scenario, error] of failures) {
      it(`${runtime}: settles ${scenario} once and retains partial output`, async () => {
        const { bridge } = await fixture(runtime);
        await bridge.handle(command(runtime, scenario));
        const events = bridge.eventsAfter("run", 0);
        expect(
          events.filter((event) =>
            ["run.completed", "run.failed", "run.cancelled"].includes(event.type),
          ),
        ).toHaveLength(1);
        expect(events.at(-1)).toMatchObject({ type: "run.failed", payload: { code: error } });
        expect(events[0]?.type).toBe("run.started");
        if (scenario === "malformed" || scenario === "crash")
          expect(events.some((event) => event.type === "assistant.completed")).toBe(true);
      });
    }

    it(`${runtime}: cancellation terminates a descendant that ignores SIGTERM`, async () => {
      const { root, binary, grant, env, codexHome } = await fixture(runtime);
      let ready!: () => void;
      const childReadyDeferred = deferred<void>();
      ready = childReadyDeferred.resolve;
      const childReady = childReadyDeferred.promise;
      const bridge = new LocalAgentHostBridge({
        hostId: "host",
        accountId: "account",
        workspaceId: "workspace",
        env,
        codexHome,
        pinnedExecutables: { [runtime]: binary },
        resolveGrant: async () => grant,
        onEvent: (event) => {
          if (event.type === "assistant.completed") ready();
        },
      });
      bridges.push(bridge);
      const start = bridge.handle(command(runtime, "cancel"));
      await childReady;
      const pid = Number(await readFile(path.join(root, "child.pid"), "utf8"));
      await bridge.handle({
        ...command(runtime, ""),
        sequence: 2,
        type: "run.cancel",
        payload: { scope: { ...scope, runtimeId: runtime }, reason: "user" },
      });
      await start;
      expect(bridge.eventsAfter("run", 0).at(-1)).toMatchObject({
        type: "run.cancelled",
        payload: { reason: "user" },
      });
      await expect
        .poll(
          () => {
            try {
              process.kill(pid, 0);
              return true;
            } catch {
              return false;
            }
          },
          { timeout: 3000 },
        )
        .toBe(false);
    });
  }

  it("bounds silent startup, total execution, and output-consumer failures", async () => {
    const { root, binary, env } = await fixture(
      "codex",
      "process.stdin.resume();setInterval(()=>{},1000);",
    );
    const startup = await runHostProcess({
      command: binary,
      args: [],
      cwd: root,
      env,
      startupMs: 40,
      timeoutMs: 300,
    });
    expect(startup.failure).toBe("startup_timeout");
    const total = await runHostProcess({
      command: binary,
      args: [],
      cwd: root,
      env,
      startupMs: 1000,
      timeoutMs: 40,
    });
    expect(total.failure).toBe("timeout");
    const aborted = new AbortController();
    aborted.abort();
    expect(
      (await runHostProcess({ command: binary, args: [], cwd: root, env, signal: aborted.signal }))
        .failure,
    ).toBe("cancelled");
    expect(
      (await runHostProcess({ command: path.join(root, "missing"), args: [], cwd: root, env }))
        .failure,
    ).toBe("spawn");
  });

  it("classifies a timed-out version probe without falling through to another executable", async () => {
    const { binary, env } = await fixture("codex", "setInterval(()=>{},1000);");
    const discovery = new LocalAgentDiscovery(env);
    expect((await discovery.detect("codex", { pinnedPath: binary })).status).toBe("timed_out");
  });

  it("bounds inactivity, verifies crash cleanup, and preserves cancellation on shutdown", async () => {
    const { root, binary, env, codexHome } = await fixture();
    const idle = await runHostProcess({
      command: binary,
      args: ["exec"],
      cwd: root,
      env,
      input: "idle",
      startupMs: 3000,
      inactivityMs: 40,
      timeoutMs: 5000,
    });
    expect(idle.failure).toBe("inactivity_timeout");
    const crashed = await runHostProcess({
      command: binary,
      args: ["exec"],
      cwd: root,
      env,
      input: "crash_tree",
    });
    expect(crashed.code).toBe(9);
    const pid = Number(await readFile(path.join(root, "child.pid"), "utf8"));
    await expect
      .poll(
        () => {
          try {
            process.kill(pid, 0);
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 3000 },
      )
      .toBe(false);
    let ready!: () => void;
    const startedDeferred = deferred<void>();
    ready = startedDeferred.resolve;
    const started = startedDeferred.promise;
    const grant = await createFolderGrant("folder", root);
    const bridge = new LocalAgentHostBridge({
      hostId: "host",
      accountId: "account",
      workspaceId: "workspace",
      env,
      codexHome,
      pinnedExecutables: { codex: binary },
      resolveGrant: async () => grant,
      onEvent: (event) => {
        if (event.type === "run.started") ready();
      },
    });
    bridges.push(bridge);
    const running = bridge.handle(command("codex", "idle"));
    await started;
    await bridge.shutdown("device_revoked");
    await running;
    expect(bridge.eventsAfter("run", 0).at(-1)).toMatchObject({
      type: "run.cancelled",
      payload: { reason: "device_revoked" },
    });
  });

  it("fails closed when a project config could introduce tools or hooks", async () => {
    const { root } = await fixture();
    await mkdir(path.join(root, ".codex"));
    await writeFile(path.join(root, ".codex", "config.toml"), "# must never be loaded");
    await expect(assertIsolatedCodexConfiguration(root)).rejects.toMatchObject({
      code: "policy_denied",
    });
  });

  it("rejects malformed, stale and cross-account commands before resolving a grant", async () => {
    let grants = 0;
    const bridge = new LocalAgentHostBridge({
      hostId: "host",
      accountId: "account",
      workspaceId: "workspace",
      resolveGrant: async () => {
        grants++;
        return null;
      },
    });
    bridges.push(bridge);
    await expect(
      bridge.handle({ ...command("codex", "hello"), protocolVersion: 99 }),
    ).rejects.toThrow();
    await expect(
      bridge.handle({ ...command("codex", "hello"), deviceId: "other" }),
    ).rejects.toThrow();
    await expect(
      bridge.handle({ ...command("codex", "hello"), timestamp: "2000-01-01T00:00:00Z" }),
    ).rejects.toThrow();
    expect(grants).toBe(0);
    await bridge.shutdown();
    await expect(bridge.handle(command("codex", "hello"))).rejects.toThrow();
  });

  it("rejects unsafe session IDs and Windows Codex execution without weakening permissions", async () => {
    const { bridge } = await fixture();
    const detected = await bridge.detect("codex");
    const start = command("codex", "hello");
    if (start.type !== "run.start") throw new Error("Invalid fixture");
    expect(() => buildInvocation("codex", start.payload, detected, "--last")).toThrow();
    expect(() => buildInvocation("codex", start.payload, detected, null, "win32")).toThrow();
  });

  it("uses Claude restricted mode and routes manual prompts through Taskilo", async () => {
    const { bridge, root } = await fixture("claude");
    const detected = await bridge.detect("claude");
    const start = command("claude", "hello");
    if (start.type !== "run.start") throw new Error("Invalid fixture");
    const invocation = buildInvocation(
      "claude",
      start.payload,
      detected,
      null,
      "darwin",
      path.join(root, "mcp.json"),
    );
    expect(invocation.args).toEqual(
      expect.arrayContaining([
        "--restricted",
        "--permission-mode",
        "manual",
        "--permission-prompts",
        "host",
        "--permission-prompt-tool",
        "mcp__taskilo_approval__approval_prompt",
      ]),
    );
    expect(invocation.args).not.toContain("bypassPermissions");
    expect(invocation.args).not.toContain("default");
  });
});

it("redacts credentials and never treats provider JSON as a bridge command", () => {
  expect(redactLocalAgentText("Bearer abc api_key=secret /home/test/private")).not.toContain(
    "secret",
  );
  const events: unknown[] = [];
  const stream = new RuntimeStream("codex", (event) => events.push(event));
  stream.push(JSON.stringify({ type: "run.cancel", payload: { reason: "user" } }));
  expect(events).toEqual([{ type: "run.warning", payload: { code: "protocol_error" } }]);
  expect(() => stream.push("{broken")).toThrow();
});

it("normalizes tools, plans, safe relative file changes and missing-session diagnostics", () => {
  const events: unknown[] = [];
  const codex = new RuntimeStream("codex", (event) => events.push(event));
  for (const [type, item] of [
    ["item.started", { id: "tool", type: "command_execution" }],
    [
      "item.completed",
      { id: "tool", type: "command_execution", exit_code: 0, aggregated_output: "done" },
    ],
    [
      "item.updated",
      { id: "plan", type: "todo_list", items: [{ text: "Review", completed: true }] },
    ],
    [
      "item.completed",
      {
        id: "files",
        type: "file_change",
        changes: [
          { path: "src/a.ts", kind: "add" },
          { path: "../private", kind: "add" },
        ],
      },
    ],
  ] as const)
    codex.push(JSON.stringify({ type, item }));
  expect(events).toContainEqual({
    type: "tool.started",
    payload: { toolCallId: "tool", name: "command_execution", title: "command_execution" },
  });
  expect(events).toContainEqual({
    type: "tool.completed",
    payload: { toolCallId: "tool", outcome: "succeeded", text: "done" },
  });
  expect(events).toContainEqual({
    type: "plan.updated",
    payload: { steps: [{ text: "Review", status: "completed" }] },
  });
  expect(events.filter((event) => (event as { type: string }).type === "file.changed")).toEqual([
    { type: "file.changed", payload: { path: "src/a.ts", change: "created" } },
  ]);
  codex.diagnostic("No saved session found with ID");
  expect(codex.sessionMissing).toBe(true);
  const claude = new RuntimeStream("claude", (event) => events.push(event));
  claude.push(
    JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "read", name: "Read" }] },
    }),
  );
  claude.push(
    JSON.stringify({
      type: "user",
      message: {
        content: [{ type: "tool_result", tool_use_id: "read", is_error: true, content: "denied" }],
      },
    }),
  );
  expect(events).toContainEqual({
    type: "tool.completed",
    payload: { toolCallId: "read", outcome: "failed", text: "denied" },
  });
});
