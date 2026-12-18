import { access, readFile } from "node:fs/promises";
import type { AdapterContext } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpConnector } from "./mcp/mcp-connector.js";
import type { OAuthMaterial } from "./mcp/mcp-oauth.js";
import type * as Installer from "./mcp/mcp-package-installer.js";
import { ensureMcpPackage } from "./mcp/mcp-package-installer.js";
import { McpSession } from "./mcp/mcp-transport.js";
import { resolveMcpStdioCredentials } from "./mcp-stdio-oauth.js";

vi.mock("./mcp/mcp-package-installer.js", async (original) => ({
  ...(await original<typeof Installer>()),
  ensureMcpPackage: vi.fn(),
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(ensureMcpPackage).mockReset();
});
const context: AdapterContext = {
  spaceId: "space",
  userId: "owner",
  botId: "bot",
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
};
function material(): OAuthMaterial {
  return {
    env: {
      AUTH: "Bearer {{oauth.access_token}}",
      NPM_CONFIG_REGISTRY: "https://registry.example.test",
      NPM_CONFIG_TOKEN: "{{oauth.access_token}}",
    },
    files: { AUTH_FILE: '{"access_token":"{{oauth.access_token}}","expiry":{{oauth.expires_at}}}' },
    oauthClient: { client_id: "client", client_secret: 'client"secret', scope: "read" },
    oauth: {
      tokens: {
        access_token: 'synthetic"token',
        token_type: "bearer",
        refresh_token: "synthetic-refresh",
        expires_in: 3600,
      },
      obtainedAt: Date.now(),
    },
  };
}
describe("host-managed stdio OAuth credentials", () => {
  it("resolves env and JSON files after token renewal without changing encrypted templates", async () => {
    const stored = material();
    const original = structuredClone(stored);
    const tokens = vi.fn(async () => stored.oauth!.tokens!);
    const resolved = await resolveMcpStdioCredentials("server", stored, { tokens });
    expect(tokens).toHaveBeenCalledOnce();
    expect(resolved.env.AUTH).toBe('Bearer synthetic"token');
    expect(JSON.parse(resolved.files.AUTH_FILE!)).toMatchObject({
      access_token: 'synthetic"token',
    });
    expect(resolved.renewAt).toBe(stored.oauth!.obtainedAt! + 3_540_000);
    expect(resolved.secrets).toContain('synthetic\\"token');
    expect(stored).toEqual(original);
  });
  it("refuses missing, expired and undocumented values before launching", async () => {
    const stored = material();
    await expect(resolveMcpStdioCredentials("server", stored)).rejects.toThrow("Reconnect");
    stored.oauth!.obtainedAt = Date.now() - 4_000_000;
    await expect(
      resolveMcpStdioCredentials("server", stored, { tokens: async () => stored.oauth!.tokens! }),
    ).rejects.toThrow("Reconnect");
    stored.env = { TOKEN: "{{oauth.unknown}}" };
    await expect(resolveMcpStdioCredentials("server", stored)).rejects.toThrow(
      "Unknown MCP OAuth template field",
    );
  });
  it("keeps literal credentials usable without OAuth and expires unrefreshable access tokens at expiry", async () => {
    expect(await resolveMcpStdioCredentials("server", { env: { KEY: "literal" } })).toMatchObject({
      env: { KEY: "literal" },
      files: {},
    });
    const stored = material();
    delete stored.oauth!.tokens!.refresh_token;
    const resolved = await resolveMcpStdioCredentials("server", stored, {
      tokens: async () => stored.oauth!.tokens!,
    });
    expect(resolved.renewAt).toBe(stored.oauth!.obtainedAt! + 3_600_000);
  });
  it.each([false, true])(
    "isolates installer settings, masks results and removes files with expiry replacement=%s",
    async (renew) => {
      const stored = material();
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      const server = {
        id: "server",
        spaceId: "space",
        userId: "owner",
        slug: "local",
        name: "Local",
        transport: "stdio",
        command: "npx",
        args: ["-y", "@example/mcp@1"],
        secretId: "secret",
        revision: 1,
        enabled: true,
      };
      const assignment = { server, serverId: server.id, allowAllTools: true, allowedTools: [] };
      const prisma = {
        botMcpServer: {
          findMany: vi.fn(async () => [assignment]),
          findFirst: vi.fn(async () => assignment),
        },
        secret: { findFirst: vi.fn(async () => ({ id: "secret", ciphertext: "ref" })) },
        mcpServer: {
          findMany: vi.fn(async () => []),
          updateMany: vi.fn(async () => ({ count: 1 })),
        },
      };
      const secrets = { load: vi.fn(async () => JSON.stringify(stored)) };
      const oauth = {
        providerFor: vi.fn(async (_server, _context, loaded) => ({
          tokens: async () => {
            loaded.material.oauth.obtainedAt = Date.now();
            return loaded.material.oauth.tokens;
          },
        })),
      };
      vi.mocked(ensureMcpPackage).mockResolvedValue({ binPath: "/synthetic/mcp" });
      let privateFile = "";
      const connect = vi
        .spyOn(McpSession.prototype, "connectStdio")
        .mockImplementation(async (options) => {
          expect(options.env!.AUTH).toBe('Bearer synthetic"token');
          privateFile = options.env!.AUTH_FILE!;
          expect(JSON.parse(await readFile(privateFile, "utf8"))).toHaveProperty(
            "access_token",
            'synthetic"token',
          );
        });
      vi.spyOn(McpSession.prototype, "listTools").mockResolvedValue({
        tools: [
          { name: "read", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
        ],
      });
      vi.spyOn(McpSession.prototype, "callTool").mockResolvedValue({
        content: [{ type: "text", text: 'synthetic\\"token' }],
      });
      const connector = new McpConnector(
        prisma as never,
        secrets as never,
        { stdioEnabled: true, allowedCommands: ["npx"] },
        oauth as never,
      );
      try {
        const tools = await connector.discoverTools(context);
        expect(connect).toHaveBeenCalledOnce();
        expect(ensureMcpPackage).toHaveBeenCalledWith(
          "@example/mcp@1",
          expect.objectContaining({
            env: { NPM_CONFIG_REGISTRY: "https://registry.example.test" },
          }),
        );
        if (renew) {
          const previousFile = privateFile;
          clock.mockReturnValue(now + 3_540_001);
          await connector.discoverTools(context);
          expect(connect).toHaveBeenCalledTimes(2);
          await expect(access(previousFile)).rejects.toThrow();
        }
        const events = [];
        for await (const event of connector.execute(
          { executionId: "execution", tool: tools[0]!.name, route: tools[0]!.route, args: {} },
          context,
        ))
          events.push(event);
        expect(JSON.stringify(events)).toContain("redacted");
        expect(JSON.stringify(events)).not.toContain("synthetic");
      } finally {
        await connector.close();
      }
      await expect(access(privateFile)).rejects.toThrow();
    },
  );
});
