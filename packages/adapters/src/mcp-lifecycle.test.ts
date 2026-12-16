import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AdapterContext, ConnectorEvent, ConnectorTool } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpConnector, mcpStdioOptionsFromEnv } from "./mcp/mcp-connector.js";
import { McpSession } from "./mcp/mcp-transport.js";
import { UNAVAILABLE_TOOL } from "./mcp-discovery.js";

const context: AdapterContext = {
  spaceId: "space",
  userId: "owner",
  botId: "bot",
  operationId: "lifecycle",
  traceId: "lifecycle",
  signal: new AbortController().signal,
};
const roots: string[] = [];
const connectors: McpConnector[] = [];
const tools = { tools: [{ name: "read", inputSchema: { type: "object" as const } }] };
async function fixture(
  options: { idleMs?: number; remote?: boolean; discoveryTimeoutMs?: number } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "taskilo-mcp-lifecycle-"));
  roots.push(root);
  const server = {
    id: "server",
    spaceId: "space",
    userId: "owner",
    name: "Reports",
    slug: "reports",
    transport: options.remote ? "streamable_http" : "stdio",
    endpoint: options.remote ? "https://mcp.example.test/mcp" : null,
    command: "node",
    args: [],
    secretId: "secret",
    revision: 1,
    enabled: true,
    healthStatus: "unknown",
    healthCheckedAt: null as Date | null,
  };
  const assignment = { server, serverId: server.id, allowAllTools: true, allowedTools: [] };
  const prisma = {
    botMcpServer: {
      findMany: vi.fn().mockResolvedValue([assignment]),
      findFirst: vi.fn().mockResolvedValue(assignment),
    },
    secret: { findFirst: vi.fn().mockResolvedValue({ id: "secret", ciphertext: "ciphertext" }) },
    mcpServer: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const secrets = {
    load: vi.fn().mockResolvedValue(
      JSON.stringify({
        args: ["--read-only"],
        files: { AUTH_FILE: "synthetic-lifecycle-document" },
      }),
    ),
  };
  const connector = new McpConnector(prisma as never, secrets as never, {
    stdioEnabled: true,
    allowedCommands: ["node"],
    idleMs: options.idleMs ?? 100,
    credentialTempRoot: root,
    discoveryTimeoutMs: options.discoveryTimeoutMs,
  });
  connectors.push(connector);
  const connect = vi
    .spyOn(McpSession.prototype, options.remote ? "connectRemote" : "connectStdio")
    .mockResolvedValue();
  const list = vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue(tools);
  const call = vi
    .spyOn(McpSession.prototype, "callTool")
    .mockResolvedValue({ content: [{ type: "text", text: "done" }] });
  const close = vi.spyOn(McpSession.prototype, "close").mockImplementation(async (afterClose) => {
    await afterClose?.();
  });
  return { connector, prisma, server, connect, list, call, close, root, secrets };
}
async function execute(connector: McpConnector, tool?: ConnectorTool) {
  const events: ConnectorEvent[] = [];
  for await (const event of connector.execute(
    {
      tool: tool?.name ?? "mcp__reports__read",
      executionId: "test",
      args: {},
      route: tool?.route ?? {
        connectorId: "mcp",
        resourceId: "server",
        toolName: "read",
        resourceRevision: 1,
      },
    },
    context,
  ))
    events.push(event);
  return events;
}
afterEach(async () => {
  await Promise.all(connectors.splice(0).map((connector) => connector.close()));
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("MCP idle processes and active calls", () => {
  it("starts an unreferenced reaper and clears it during shutdown", async () => {
    vi.useFakeTimers();
    try {
      const f = await fixture();
      await f.connector.discoverTools(context);
      expect(vi.getTimerCount()).toBe(1);
      await f.connector.close();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("reaps only idle stdio processes, cleans their files and starts again on demand", async () => {
    const f = await fixture();
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await f.connector.discoverTools(context);
    expect(await readdir(f.root)).toHaveLength(1);
    expect(await f.connector.reapIdle(now + 99)).toBe(0);
    expect(await f.connector.reapIdle(now + 100)).toBe(1);
    expect(f.close).toHaveBeenCalledTimes(1);
    expect(await readdir(f.root)).toEqual([]);
    now += 101;
    expect(await f.connector.discoverTools(context)).toHaveLength(1);
    expect(f.connect).toHaveBeenCalledTimes(2);
  });
  it("leaves remote sessions and deployments that disable reaping alone", async () => {
    const remote = await fixture({ remote: true });
    await remote.connector.discoverTools(context);
    expect(await remote.connector.reapIdle(Date.now() + 100000)).toBe(0);
    await remote.connector.close();
    const local = await fixture({ idleMs: 0 });
    await local.connector.discoverTools(context);
    expect(await local.connector.reapIdle(Date.now() + 100000)).toBe(0);
    expect(mcpStdioOptionsFromEnv({ MCP_STDIO_IDLE_MS: "0" }).idleMs).toBe(0);
  });
  it("does not reap a running tool and starts the idle interval after it completes", async () => {
    const f = await fixture();
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const started = deferred();
    const result = deferred<Awaited<ReturnType<McpSession["callTool"]>>>();
    f.call.mockImplementation(async () => {
      started.resolve();
      return result.promise;
    });
    const pending = execute(f.connector);
    await started.promise;
    now = 10000;
    expect(await f.connector.reapIdle(now)).toBe(0);
    expect(f.close).not.toHaveBeenCalled();
    result.resolve({ content: [{ type: "text", text: "finished" }] });
    expect((await pending)[0]?.type).toBe("result");
    expect(await f.connector.reapIdle(now + 99)).toBe(0);
    expect(await f.connector.reapIdle(now + 100)).toBe(1);
  });
  it("lets another call finish after one transport fails and closes only the old process", async () => {
    const f = await fixture();
    const started = deferred();
    const result = deferred<Awaited<ReturnType<McpSession["callTool"]>>>();
    f.call
      .mockImplementationOnce(async () => {
        started.resolve();
        return result.promise;
      })
      .mockRejectedValueOnce(new Error("transport failed"));
    const first = execute(f.connector);
    await started.promise;
    const old = f.connect.mock.instances[0];
    expect((await execute(f.connector))[0]?.type).toBe("error");
    expect(f.close).not.toHaveBeenCalled();
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(2);
    result.resolve({ content: [{ type: "text", text: "original completed" }] });
    expect((await first)[0]?.type).toBe("result");
    expect(f.close.mock.instances).toEqual([old]);
    expect(await readdir(f.root)).toHaveLength(1);
  });
  it("holds a lease during discovery and shared connection tests", async () => {
    const f = await fixture();
    await f.connector.discoverTools(context);
    for (const probe of [false, true]) {
      const started = deferred();
      const result = deferred<typeof tools>();
      f.list.mockImplementationOnce(async () => {
        started.resolve();
        return result.promise;
      });
      const pending = probe
        ? f.connector.probe(f.server as never, context)
        : f.connector.discoverTools(context);
      await started.promise;
      expect(await f.connector.reapIdle(Date.now() + 100000)).toBe(0);
      result.resolve(tools);
      await pending;
    }
  });
  it("retries a lost HTTP session once, but never retries application errors", async () => {
    const f = await fixture({ remote: true });
    f.call.mockRejectedValueOnce(new StreamableHTTPError(404, "session gone"));
    expect((await execute(f.connector))[0]?.type).toBe("result");
    expect(f.call).toHaveBeenCalledTimes(2);
    expect(f.connect).toHaveBeenCalledTimes(2);
    f.call.mockRejectedValueOnce(new Error("application refused"));
    expect((await execute(f.connector))[0]?.type).toBe("error");
    expect(f.call).toHaveBeenCalledTimes(3);
  });
  it("stops after a second lost-session response", async () => {
    const f = await fixture({ remote: true });
    f.call.mockRejectedValue(new StreamableHTTPError(404, "session gone"));
    expect((await execute(f.connector))[0]?.type).toBe("error");
    expect(f.call).toHaveBeenCalledTimes(2);
    expect(f.connect).toHaveBeenCalledTimes(2);
  });
  it("keeps the process leased through app loading without replaying a delivered result", async () => {
    const f = await fixture();
    const resource = deferred<Awaited<ReturnType<McpSession["readResource"]>>>();
    const read = vi.spyOn(McpSession.prototype, "readResource").mockReturnValue(resource.promise);
    const events: ConnectorEvent[] = [];
    const pending = (async () => {
      for await (const event of f.connector.execute(
        {
          tool: "mcp__reports__read",
          executionId: "app",
          args: {},
          withApp: true,
          route: {
            connectorId: "mcp",
            resourceId: "server",
            toolName: "read",
            resourceRevision: 1,
            appResourceUri: "ui://reports/view",
          },
        },
        context,
      ))
        events.push(event);
    })();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    expect(events[0]?.type).toBe("result");
    expect(await f.connector.reapIdle(Date.now() + 100000)).toBe(0);
    resource.reject(new StreamableHTTPError(404, "session gone"));
    await pending;
    expect(events).toHaveLength(1);
    expect(f.call).toHaveBeenCalledOnce();
    expect(f.connect).toHaveBeenCalledOnce();
  });
});

describe("MCP discovery backoff and diagnostics", () => {
  it("waits for an hour before retrying an unchanged deployment-policy refusal", async () => {
    const f = await fixture();
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    f.server.command = "not-allowed";
    await f.connector.discoverTools(context);
    expect(f.secrets.load).toHaveBeenCalledTimes(1);
    now += 1800000;
    await f.connector.discoverTools(context);
    expect(f.secrets.load).toHaveBeenCalledTimes(1);
    now += 1800001;
    await f.connector.discoverTools(context);
    expect(f.secrets.load).toHaveBeenCalledTimes(2);
    expect(f.connect).not.toHaveBeenCalled();
    expect(await readdir(f.root)).toEqual([]);
  });
  it("evicts and backs off a live session that times out during listing", async () => {
    const f = await fixture({ discoveryTimeoutMs: 10 });
    f.list.mockImplementationOnce(
      async (options) =>
        new Promise((_, reject) => {
          options!.signal!.addEventListener("abort", () => reject(options!.signal!.reason), {
            once: true,
          });
        }),
    );
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe(UNAVAILABLE_TOOL);
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(f.close).toHaveBeenCalledTimes(1));
  });
  it("does not poison a healthy session or its health when a discovery caller cancels", async () => {
    const f = await fixture();
    await f.connector.discoverTools(context);
    f.prisma.mcpServer.updateMany.mockClear();
    const abort = new AbortController();
    abort.abort(new Error("cancelled"));
    f.list.mockRejectedValueOnce(abort.signal.reason);
    expect(await f.connector.discoverTools({ ...context, signal: abort.signal })).toEqual([]);
    expect(f.close).not.toHaveBeenCalled();
    expect(f.prisma.mcpServer.updateMany).not.toHaveBeenCalled();
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe("read");
    expect(f.connect).toHaveBeenCalledTimes(1);
  });
  it("keeps a replacement session and its successful health when older discovery fails", async () => {
    const f = await fixture();
    const started = deferred();
    const result = deferred<typeof tools>();
    f.list.mockImplementationOnce(async () => {
      started.resolve();
      return result.promise;
    });
    const old = f.connector.discoverTools(context);
    await started.promise;
    f.call.mockRejectedValueOnce(new Error("old transport failed"));
    await execute(f.connector);
    f.secrets.load.mockResolvedValue(
      JSON.stringify({ files: { AUTH_FILE: "new-private-document" } }),
    );
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(2);
    const writesBeforeOldFailure = f.prisma.mcpServer.updateMany.mock.calls.length;
    result.reject(new Error("old failure synthetic-lifecycle-document"));
    const failed = await old;
    expect(failed[0]?.description).not.toContain("synthetic-lifecycle-document");
    expect(f.prisma.mcpServer.updateMany).toHaveBeenCalledTimes(writesBeforeOldFailure);
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe("read");
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(f.close).toHaveBeenCalledTimes(1);
  });
  it("backs off transient outages, doubles the delay and resets on edits or later health recovery", async () => {
    const f = await fixture();
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    f.connect.mockRejectedValue(new Error("temporary outage"));
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe(UNAVAILABLE_TOOL);
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(1);
    now += 30001;
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(2);
    now += 30001;
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(2);
    f.server.revision++;
    await f.connector.discoverTools(context);
    expect(f.connect).toHaveBeenCalledTimes(3);
    f.server.healthStatus = "ok";
    f.server.healthCheckedAt = new Date(now + 1);
    f.connect.mockResolvedValue();
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe("read");
    expect(f.connect).toHaveBeenCalledTimes(4);
  });
  it("returns a redacted diagnostic without contacting a server and rechecks assignment", async () => {
    const f = await fixture();
    f.connect.mockRejectedValue(new Error("failed synthetic-lifecycle-document"));
    const tool = (await f.connector.discoverTools(context))[0]!;
    expect(tool.description).not.toContain("synthetic-lifecycle-document");
    expect(tool.readOnly).toBe(true);
    const failure = await execute(f.connector, tool);
    expect(failure).toMatchObject([
      { type: "error", message: expect.stringContaining("unavailable") },
    ]);
    expect(JSON.stringify(failure)).not.toContain("synthetic-lifecycle-document");
    expect(f.call).not.toHaveBeenCalled();
    f.prisma.botMcpServer.findFirst.mockResolvedValue(null as never);
    expect(await execute(f.connector, tool)).toEqual([
      { type: "error", message: "MCP tool is not assigned to this bot" },
    ]);
    expect(f.connect).toHaveBeenCalledTimes(1);
  });
  it("bypasses a previous wait immediately after a successful explicit probe", async () => {
    const f = await fixture();
    f.connect.mockRejectedValueOnce(new Error("temporary outage"));
    await f.connector.discoverTools(context);
    expect((await f.connector.probe(f.server as never, context)).status).toBe("ok");
    expect((await f.connector.discoverTools(context))[0]?.route?.toolName).toBe("read");
    expect(f.connect).toHaveBeenCalledTimes(3);
  });
});
