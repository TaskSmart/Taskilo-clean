import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { McpServerConfigInput } from "@rakazo/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpConnector } from "./mcp/mcp-connector.js";
import { McpSession } from "./mcp/mcp-transport.js";
import { createMcpCredentialFiles, mcpCredentialFileSecrets } from "./mcp-credential-files.js";

const roots: string[] = [];
const context = {
  spaceId: "space",
  userId: "owner",
  botId: "bot",
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
};
async function root() {
  const path = await mkdtemp(join(tmpdir(), "taskilo-mcp-files-test-"));
  roots.push(path);
  return path;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
function fixture(
  directory: string,
  material = {
    args: ["--token", "synthetic-argument-secret"],
    files: { CREDENTIAL_FILE: '{"password":"short","token":"synthetic-file-token"}' },
  },
) {
  const server = {
    id: "server",
    spaceId: "space",
    userId: "owner",
    slug: "files",
    name: "Files",
    transport: "stdio",
    command: "node",
    args: ["legacy-not-used"],
    secretId: "secret",
    revision: 1,
    enabled: true,
  };
  const prisma = {
    botMcpServer: {
      findMany: vi.fn().mockResolvedValue([{ server, allowAllTools: true }]),
      findFirst: vi.fn().mockResolvedValue({ server, allowAllTools: true }),
    },
    mcpServer: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    secret: { findFirst: vi.fn().mockResolvedValue({ id: "secret", ciphertext: "encrypted" }) },
  };
  const secrets = { load: vi.fn().mockResolvedValue(JSON.stringify(material)) };
  const connector = new McpConnector(prisma as never, secrets as never, {
    stdioEnabled: true,
    allowedCommands: ["node"],
    credentialTempRoot: directory,
  });
  vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue({
    tools: [{ name: "read", inputSchema: { type: "object" } }],
  });
  return { connector, prisma, server, secrets };
}
describe("private MCP credential files", () => {
  it("registers numeric and boolean credential fields for payload redaction", () => {
    expect(
      mcpCredentialFileSecrets({
        AUTH_FILE: '{"pin":2468,"password":true,"nested":{"token":98765}}',
      }),
    ).toEqual(expect.arrayContaining(["2468", "true", "98765"]));
  });
  it("redacts echoed file fields and replaces private files when encrypted material rotates", async () => {
    const directory = await root();
    const { connector, secrets } = fixture(directory);
    const connect = vi.spyOn(McpSession.prototype, "connectStdio").mockResolvedValue();
    vi.spyOn(McpSession.prototype, "callTool").mockResolvedValue({
      content: [{ type: "text", text: "short synthetic-file-token synthetic-argument-secret" }],
    });
    try {
      const events = [];
      for await (const event of connector.execute(
        {
          tool: "mcp__files__read",
          args: {},
          executionId: "test",
          route: { connectorId: "mcp", resourceId: "server", toolName: "read" },
        },
        context,
      ))
        events.push(event);
      const result = JSON.stringify(events);
      expect(events.some((event) => event.type === "result")).toBe(true);
      for (const value of ["short", "synthetic-file-token", "synthetic-argument-secret"])
        expect(result).not.toContain(value);
      const first = connect.mock.calls[0]![0].env!.CREDENTIAL_FILE!;
      secrets.load.mockResolvedValue(
        JSON.stringify({
          args: ["--token", "rotated-argument"],
          files: { CREDENTIAL_FILE: "rotated-file-content" },
        }),
      );
      await connector.discoverTools(context);
      const second = connect.mock.calls[1]![0].env!.CREDENTIAL_FILE!;
      expect(second).not.toBe(first);
      await expect(stat(first)).rejects.toMatchObject({ code: "ENOENT" });
      expect(await readFile(second, "utf8")).toBe("rotated-file-content");
    } finally {
      await connector.close();
    }
    expect(await readdir(directory)).toEqual([]);
  });
  it("creates isolated private directories and files, then removes them idempotently", async () => {
    const directory = await root();
    const first = await createMcpCredentialFiles({ AUTH_FILE: "synthetic-file-value" }, directory);
    const second = await createMcpCredentialFiles({ AUTH_FILE: "different-value" }, directory);
    expect(first.env.AUTH_FILE).not.toBe(second.env.AUTH_FILE);
    expect((await stat(dirname(first.env.AUTH_FILE!))).mode & 0o777).toBe(0o700);
    expect((await stat(first.env.AUTH_FILE!)).mode & 0o777).toBe(0o600);
    expect(await readFile(first.env.AUTH_FILE!, "utf8")).toBe("synthetic-file-value");
    await first.cleanup();
    await first.cleanup();
    await expect(stat(first.env.AUTH_FILE!)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(second.env.AUTH_FILE!, "utf8")).toBe("different-value");
    await second.cleanup();
    expect(await readdir(directory)).toEqual([]);
  });
  it("rejects path traversal and oversized files before creating anything", async () => {
    const directory = await root();
    for (const files of [
      { "../escape": "value" },
      { AUTH_FILE: "x".repeat(65537) },
      Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`FILE_${i}`, "value"])),
    ]) {
      await expect(createMcpCredentialFiles(files, directory)).rejects.toThrow(
        /^Invalid MCP credential files$/,
      );
    }
    expect(await readdir(directory)).toEqual([]);
  });
  it("rejects file/environment name collisions at the shared contract", () => {
    const parsed = McpServerConfigInput.safeParse({
      name: "Files",
      slug: "files",
      transport: "stdio",
      command: "node",
      files: { AUTH_FILE: "secret" },
      env: { AUTH_FILE: "shadow" },
    });
    expect(parsed.success).toBe(false);
  });
  it("extracts complete documents, short password fields and non-JSON credential values for redaction", () => {
    expect(
      mcpCredentialFileSecrets({
        AUTH_FILE: '{"password":"tiny","nested":{"token":"synthetic-token"}}',
        ENV_FILE: "KEY=small\nsynthetic-private-line",
      }),
    ).toEqual(
      expect.arrayContaining(["tiny", "synthetic-token", "small", "synthetic-private-line"]),
    );
  });
  it("uses encrypted arguments and reuses the same private file until the session closes", async () => {
    const directory = await root();
    const { connector } = fixture(directory);
    const connect = vi
      .spyOn(McpSession.prototype, "connectStdio")
      .mockImplementation(async (options) => {
        expect(options.args).toEqual(["--token", "synthetic-argument-secret"]);
        expect(await readFile(options.env!.CREDENTIAL_FILE!, "utf8")).toContain(
          "synthetic-file-token",
        );
      });
    try {
      expect(await connector.discoverTools(context)).toHaveLength(1);
      await connector.discoverTools(context);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(await readdir(directory)).toHaveLength(1);
    } finally {
      await connector.close();
    }
    expect(await readdir(directory)).toEqual([]);
  });
  it("cleans failed startup and redacts individual file fields from persisted health", async () => {
    const directory = await root();
    const { connector, prisma } = fixture(directory);
    vi.spyOn(McpSession.prototype, "connectStdio").mockRejectedValue(
      new Error("short synthetic-file-token synthetic-argument-secret"),
    );
    try {
      expect(await connector.discoverTools(context)).toMatchObject([
        { route: { toolName: "__rakazo_unavailable" } },
      ]);
      const writes = JSON.stringify(prisma.mcpServer.updateMany.mock.calls);
      for (const secret of ["short", "synthetic-file-token", "synthetic-argument-secret"])
        expect(writes).not.toContain(secret);
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await connector.close();
    }
  });
  it("removes probe-only credential files and cleans when the child exits", async () => {
    const directory = await root();
    const { connector, server } = fixture(directory);
    let child: McpSession | undefined;
    vi.spyOn(McpSession.prototype, "connectStdio").mockImplementation(async function (
      this: McpSession,
    ) {
      child = this;
    });
    try {
      expect((await connector.probe(server as never, context)).status).toBe("ok");
      expect(await readdir(directory)).toEqual([]);
      await connector.discoverTools(context);
      expect(await readdir(directory)).toHaveLength(1);
      child!.client.onclose?.();
      await vi.waitFor(async () => expect(await readdir(directory)).toEqual([]));
    } finally {
      await connector.close();
    }
  });
});
