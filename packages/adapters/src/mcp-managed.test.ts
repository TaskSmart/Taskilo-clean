import type { AdapterContext } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpConnector } from "./mcp/mcp-connector.js";
import type * as McpPackageInstaller from "./mcp/mcp-package-installer.js";
import { ensureMcpPackage } from "./mcp/mcp-package-installer.js";
import { McpSession } from "./mcp/mcp-transport.js";

vi.mock("./mcp/mcp-package-installer.js", async (original) => ({
  ...(await original<typeof McpPackageInstaller>()),
  ensureMcpPackage: vi.fn(),
}));

const SERVER = {
  id: "server",
  spaceId: "space",
  userId: "owner",
  name: "Read reports",
  slug: "reports",
  transport: "stdio",
  command: "npx",
  args: ["-y", "@example/report@1", "--read-only"],
  secretId: null,
  revision: 3,
  enabled: true,
};
const CONTEXT: AdapterContext = {
  spaceId: "space",
  userId: "owner",
  botId: "bot",
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
};
function fixture(server = SERVER, options = {}) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    botMcpServer: {
      findMany: vi.fn().mockResolvedValue([{ server, serverId: server.id, allowAllTools: true }]),
    },
    mcpServer: { findMany: vi.fn(async () => []), updateMany },
    secret: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const connector = new McpConnector(prisma as never, {} as never, {
    stdioEnabled: true,
    allowedCommands: ["npx"],
    discoveryTimeoutMs: 100,
    ...options,
  });
  return { connector, prisma, updateMany };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(ensureMcpPackage).mockReset();
});

async function closeAfter<T>(connector: McpConnector, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } finally {
    await connector.close();
  }
}

describe("managed MCP launch", () => {
  it("checks the deployment policy before installing or starting a package", async () => {
    const connect = vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    const { connector } = fixture(SERVER, { stdioEnabled: false });
    await closeAfter(connector, async () => {
      expect(await connector.discoverTools(CONTEXT)).toMatchObject([
        { route: { toolName: "__rakazo_unavailable" } },
      ]);
      expect(ensureMcpPackage).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    });
  });

  it.each([
    { ...SERVER, args: ["https://example.test/server.tgz"] },
    { ...SERVER, args: ["-c", "echo unsafe"] },
    { ...SERVER, command: "pnpm", args: ["dlx", "package"] },
  ])("refuses unsupported package invocations before launching: $command $args", async (server) => {
    const connect = vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    const { connector } = fixture(server, { allowedCommands: [server.command] });
    await closeAfter(connector, async () => {
      expect(await connector.discoverTools(CONTEXT)).toMatchObject([
        { route: { toolName: "__rakazo_unavailable" } },
      ]);
      expect(ensureMcpPackage).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    });
  });

  it("installs once and passes only the bin arguments to the stdio launcher", async () => {
    const bin = Object.freeze({ binPath: "/synthetic/managed/report" });
    vi.mocked(ensureMcpPackage).mockResolvedValue(bin);
    const connect = vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue({
      tools: [
        { name: "read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
        { name: "write", inputSchema: { type: "object" } },
      ],
    });
    const { connector, updateMany } = fixture();
    await closeAfter(connector, async () => {
      const tools = await connector.discoverTools(CONTEXT);
      expect(tools[0]).toMatchObject({ readOnly: true });
      expect(tools[1]?.readOnly).toBeUndefined();
      await connector.discoverTools(CONTEXT);
      expect(ensureMcpPackage).toHaveBeenCalledTimes(1);
      expect(ensureMcpPackage).toHaveBeenCalledWith(
        "@example/report@1",
        expect.objectContaining({ signal: CONTEXT.signal }),
      );
      expect(connect).toHaveBeenCalledWith(
        expect.objectContaining({
          command: "npx",
          installedBin: bin,
          args: ["--read-only"],
          timeoutMs: 30_000,
        }),
      );
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "server", revision: 3 },
          data: expect.objectContaining({ healthStatus: "ok", healthToolCount: 2 }),
        }),
      );
      expect(updateMany).toHaveBeenCalledTimes(1);
    });
  });

  it("does not hold up discovery or kill a package install that finishes later", async () => {
    let finish!: (value: { binPath: string }) => void;
    vi.mocked(ensureMcpPackage).mockImplementation(async (_spec, options) => {
      options?.onInstall?.();
      const pendingResult = deferred<{ binPath: string }>();
      finish = pendingResult.resolve;
      return pendingResult.promise;
    });
    vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue({
      tools: [{ name: "read", inputSchema: { type: "object" } }],
    });
    const { connector, updateMany } = fixture(SERVER, { discoveryTimeoutMs: 10 });
    try {
      expect(await connector.discoverTools(CONTEXT)).toMatchObject([
        { route: { toolName: "__rakazo_unavailable" } },
      ]);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ healthStatus: "installing" }) }),
      );
      finish({ binPath: "/synthetic/managed/report" });
      expect(await connector.discoverTools(CONTEXT)).toHaveLength(1);
      expect(ensureMcpPackage).toHaveBeenCalledTimes(1);
    } finally {
      finish?.({ binPath: "/synthetic/managed/report" });
      await connector.close();
    }
  });

  it("shares concurrent probes, records their revision, and closes the isolated process", async () => {
    vi.mocked(ensureMcpPackage).mockResolvedValue({ binPath: "/synthetic/managed/report" });
    vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    const list = vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue({ tools: [] });
    const close = vi.spyOn(McpSession.prototype, "close").mockResolvedValue();
    const { connector, updateMany } = fixture();
    await closeAfter(connector, async () => {
      const scope = { spaceId: "space", userId: "owner" };
      const one = connector.probe(SERVER as never, scope);
      const two = connector.probe(SERVER as never, scope);
      expect(one).toBe(two);
      expect(await one).toEqual({ status: "ok", message: null, toolCount: 0 });
      expect(list).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "server", revision: 3 } }),
      );
    });
  });

  it("refuses a cross-tenant or disabled probe before touching credentials or transport", async () => {
    const connect = vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    const { connector, prisma, updateMany } = fixture();
    await closeAfter(connector, async () => {
      for (const scope of [
        { spaceId: "other", userId: "owner" },
        { spaceId: "space", userId: "other" },
      ])
        expect(await connector.probe(SERVER as never, scope)).toMatchObject({ status: "error" });
      expect(await connector.probe({ ...SERVER, enabled: false } as never, CONTEXT)).toMatchObject({
        status: "error",
      });
      expect(prisma.secret.findFirst).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
    });
  });
});
