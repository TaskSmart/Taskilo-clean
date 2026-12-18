import { deferred as createDeferred } from "@rakazo/core/test-async";
import { getLogger } from "@rakazo/logging";
import { describe, expect, it, vi } from "vitest";
import type { OAuthMaterial } from "./mcp/mcp-oauth.js";
import {
  McpOAuthBroker,
  McpOAuthServerMismatchError,
  McpReauthorizationRequiredError,
} from "./mcp/mcp-oauth.js";

const actor = { spaceId: "space", userId: "owner" };
const endpoint = "https://mcp.example.test/mcp";
function deferred() {
  return createDeferred<void>();
}

function fixture(initial?: OAuthMaterial) {
  let sequence = 0;
  const server = {
    id: "server",
    endpoint: endpoint as string | null,
    transport: "streamable_http",
    secretId: initial ? "initial" : (null as string | null),
  };
  const rows = new Map<string, { id: string; ciphertext: string }>();
  const blobs = new Map<string, string>();
  if (initial) {
    blobs.set("initial-ciphertext", JSON.stringify(initial));
    rows.set("initial", { id: "initial", ciphertext: "initial-ciphertext" });
  }
  let pause: ReturnType<typeof deferred> | undefined;
  const secrets = {
    load: vi.fn(async (ref: string) => {
      const value = blobs.get(ref);
      if (!value) throw new Error("Missing synthetic secret");
      return value;
    }),
    put: vi.fn(async (text: string) => {
      const id = `prepared-${++sequence}`;
      const ciphertext = `ciphertext-${id}`;
      blobs.set(ciphertext, text);
      const wait = pause;
      pause = undefined;
      await wait?.promise;
      return { id, ciphertext };
    }),
    delete: vi.fn(async (ref: string) => {
      blobs.delete(ref);
    }),
  };
  const secret = {
    findFirst: vi.fn(async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null),
    create: vi.fn(async ({ data }: { data: { id: string; ciphertext: string } }) => {
      rows.set(data.id, data);
      return data;
    }),
    deleteMany: vi.fn(async ({ where }: { where: { id: string } }) => ({
      count: Number(rows.delete(where.id)),
    })),
    count: vi.fn(
      async ({ where }: { where: { ciphertext: string } }) =>
        [...rows.values()].filter((row) => row.ciphertext === where.ciphertext).length,
    ),
  };
  const mcpServer = {
    findFirst: vi.fn(async () => ({ ...server })),
    update: vi.fn(async ({ data }: { data: { secretId?: string | null } }) => {
      if (data.secretId !== undefined) server.secretId = data.secretId;
      return { ...server };
    }),
  };
  const tx = { secret, mcpServer, $executeRaw: vi.fn(), $queryRaw: vi.fn() };
  const zero = { count: vi.fn(async () => 0) };
  const sessions = new Map<string, Record<string, unknown>>();
  const mcpOAuthSession = {
    count: vi.fn(async () => sessions.size),
    create: vi.fn(async ({ data }: { data: { id: string } }) => {
      sessions.set(data.id, { ...data, createdAt: new Date() });
      return data;
    }),
    findFirst: vi.fn(async ({ where }: { where: { id: string } }) => sessions.get(where.id)),
    deleteMany: vi.fn(async ({ where }: { where: { id?: string } }) => ({
      count: where.id ? Number(sessions.delete(where.id)) : 0,
    })),
  };
  const prisma = {
    ...tx,
    botSecret: zero,
    vaultCredential: zero,
    integrationProviderConfig: zero,
    mcpOAuthSession,
    $transaction: vi.fn(async (use: (client: typeof tx) => unknown) => use(tx)),
  };
  const network = vi.fn<typeof fetch>();
  const broker = new McpOAuthBroker(prisma as never, secrets as never, {
    fetch: network,
    resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
  });
  const material = (): OAuthMaterial => {
    const row = server.secretId ? rows.get(server.secretId) : undefined;
    return row ? JSON.parse(blobs.get(row.ciphertext)!) : {};
  };
  const provider = () => broker.providerFor({ ...server }, actor);
  const disconnect = () => broker.disconnect({ serverId: server.id, ...actor });
  const seedSession = () => {
    const id = "persisted-session";
    const redirectUri = "https://app.example.test/callback";
    blobs.set(id, JSON.stringify({ ...material(), oauth: { ...material().oauth, redirectUri } }));
    sessions.set(id, {
      id,
      serverId: server.id,
      endpoint,
      redirectUri,
      oauthCiphertext: id,
      createdAt: new Date(),
    });
    return id;
  };
  return {
    broker,
    restart: () =>
      new McpOAuthBroker(prisma as never, secrets as never, {
        fetch: network,
        resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
      }),
    server,
    secrets,
    material,
    provider,
    disconnect,
    network,
    seedSession,
    pauseNextPut: () => (pause = deferred()),
  };
}

describe("MCP authorization generation", () => {
  it("retains and raises a reset marker even when the server has no credential", async () => {
    const f = fixture();
    await f.disconnect();
    expect(f.material()).toEqual({ oauthGeneration: 1 });
    await f.disconnect();
    expect(f.material()).toEqual({ oauthGeneration: 2 });
  });
  it("preserves static launch material and refuses tokens from a disconnected provider", async () => {
    const launch = {
      args: ["--read"],
      env: { KEY: "synthetic-static-key" },
      files: { AUTH_FILE: "synthetic-document" },
    };
    const f = fixture({
      ...launch,
      oauth: { tokens: { access_token: "old", token_type: "bearer" } },
    });
    const provider = await f.provider();
    expect(provider).toBeTruthy();
    await f.disconnect();
    await expect(
      provider!.saveTokens({ access_token: "late", token_type: "bearer" }),
    ).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
    expect(f.material()).toEqual({ ...launch, oauthGeneration: 1 });
    expect(f.secrets.put).toHaveBeenCalledOnce();
  });
  it("refuses an old provider without disturbing a newer authorization", async () => {
    const f = fixture({ oauth: { tokens: { access_token: "old", token_type: "bearer" } } });
    const old = await f.provider();
    await f.disconnect();
    const current = await f.broker.providerFor({ ...f.server }, actor, {
      material: { oauthGeneration: 1, oauth: { redirectUri: "https://app.example.test/callback" } },
    });
    await current!.saveTokens({ access_token: "new", token_type: "bearer" });
    const accepted = f.material();
    await expect(
      old!.saveDiscoveryState?.({ authorizationServerUrl: "https://old.example.test" }),
    ).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
    expect(f.material()).toEqual(accepted);
  });
  it("discards a prepared token write if disconnect wins before its CAS commit", async () => {
    const f = fixture({ oauth: { tokens: { access_token: "old", token_type: "bearer" } } });
    const old = await f.provider();
    const gate = f.pauseNextPut();
    const write = old!.saveTokens({ access_token: "late", token_type: "bearer" });
    await vi.waitFor(() => expect(f.secrets.put).toHaveBeenCalledOnce());
    await f.disconnect();
    gate.resolve();
    await expect(write).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
    expect(f.material()).toEqual({ oauthGeneration: 1 });
    expect(f.secrets.delete).toHaveBeenCalledWith("ciphertext-prepared-1", {
      recordId: "prepared-1",
      signal: expect.any(AbortSignal),
    });
  });
  it("re-reads the generation when overlapping resets race", async () => {
    const f = fixture({ oauthGeneration: 4, oauth: {} });
    const gate = f.pauseNextPut();
    const first = f.disconnect();
    await vi.waitFor(() => expect(f.secrets.put).toHaveBeenCalledOnce());
    await f.disconnect();
    expect(f.material().oauthGeneration).toBe(5);
    gate.resolve();
    await first;
    expect(f.material()).toEqual({ oauthGeneration: 6 });
  });
  it("refuses a persisted pre-disconnect callback before sending a code to the provider", async () => {
    const f = fixture({ oauth: { codeVerifier: "synthetic-verifier" } });
    const sessionId = f.seedSession();
    await f.disconnect();
    await expect(
      f.broker.complete({ sessionId, state: sessionId, code: "synthetic-code", ...actor }),
    ).rejects.toThrow("MCP OAuth session is invalid or expired");
    expect(f.network).not.toHaveBeenCalled();
    expect(f.material()).toEqual({ oauthGeneration: 1 });
    await expect(
      f.broker.complete({ sessionId, state: sessionId, code: "synthetic-code", ...actor }),
    ).rejects.toThrow("invalid or expired");
  });
  it("keeps the first client binding when concurrent flows discover different issuers", async () => {
    const client = { client_id: "client", client_secret: "synthetic-client-secret" };
    const f = fixture({ oauthClient: client, oauth: {} });
    const first = await f.provider();
    const second = await f.provider();
    await first!.saveDiscoveryState?.({ authorizationServerUrl: "https://first.example.test/" });
    await second!.saveDiscoveryState?.({ authorizationServerUrl: "https://second.example.test/" });
    const sessionId = f.seedSession();
    expect(await first!.clientInformation()).toMatchObject(client);
    await first!.saveCodeVerifier("first-verifier");
    const accepted = f.material();
    expect(await second!.clientInformation()).toMatchObject(client);
    await expect(second!.saveCodeVerifier("second-verifier")).rejects.toBeInstanceOf(
      McpOAuthServerMismatchError,
    );
    expect(f.material()).toEqual(accepted);
    await expect(
      f.broker.complete({ sessionId, state: sessionId, code: "synthetic-code", ...actor }),
    ).rejects.toBeInstanceOf(McpOAuthServerMismatchError);
    expect(f.network).not.toHaveBeenCalled();
    expect(f.material()).toEqual(accepted);
  });
  it.each([
    { anonymous: false, rejection: false },
    { anonymous: true, rejection: false },
    { anonymous: false, rejection: true },
    { anonymous: false, rejection: false, stdio: true, persisted: false },
    { anonymous: false, rejection: false, stdio: true, persisted: true },
  ])(
    "completes a registered-client SDK flow with anonymous access=%s without dynamic registration or live networking",
    async ({ anonymous, rejection, stdio, persisted }) => {
      const f = fixture({
        oauthClient: {
          client_id: "configured-client",
          client_secret: "synthetic-client-secret",
          scope: "chosen",
          authorization_params: "prompt=consent",
          ...(stdio ? { authorization_server: "https://auth.example.test/" } : {}),
        },
        secret: "synthetic-static-secret",
        headers: { Authorization: "Bearer synthetic-static-header" },
        env: { STATIC_TOKEN: "synthetic-static-env" },
      });
      if (stdio) {
        f.server.transport = "stdio";
        f.server.endpoint = null;
      }
      const requests: {
        url: string;
        method: string;
        body: string;
        authorization: string | null;
      }[] = [];
      f.network.mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        const host = request.headers.get("host");
        if (host) url.host = host;
        const body = request.method === "POST" ? await request.text() : "";
        requests.push({
          url: url.href,
          method: request.method,
          body,
          authorization: request.headers.get("authorization"),
        });
        if (url.href === endpoint && anonymous) {
          if (request.method !== "POST") return new Response(null, { status: 405 });
          const message = JSON.parse(body);
          if (message.id === undefined) return new Response(null, { status: 202 });
          return Response.json({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              protocolVersion: "2025-03-26",
              capabilities: {},
              serverInfo: { name: "offline", version: "1" },
            },
          });
        }
        if (url.href === endpoint)
          return new Response(null, {
            status: 401,
            headers: {
              "WWW-Authenticate":
                'Bearer resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"',
            },
          });
        if (url.href === "https://mcp.example.test/.well-known/oauth-protected-resource/mcp")
          return Response.json({
            resource: endpoint,
            authorization_servers: ["https://auth.example.test"],
            scopes_supported: ["advertised"],
          });
        if (url.href === "https://auth.example.test/.well-known/oauth-authorization-server")
          return Response.json({
            issuer: "https://auth.example.test",
            authorization_endpoint: "https://auth.example.test/authorize",
            token_endpoint: "https://auth.example.test/token",
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["client_secret_post"],
          });
        if (url.href === "https://auth.example.test/token") {
          const params = new URLSearchParams(body);
          expect(params.get("client_id")).toBe("configured-client");
          expect(params.get("client_secret")).toBe("synthetic-client-secret");
          expect(params.get("code_verifier")).toBeTruthy();
          if (stdio) expect(params.get("resource")).toBeNull();
          if (rejection)
            return Response.json(
              { error: "invalid_request", error_description: "Rejected synthetic-client-secret" },
              { status: 400 },
            );
          return Response.json({ access_token: "synthetic-fresh-token", token_type: "bearer" });
        }
        throw new Error(`Unexpected synthetic request: ${url.href}`);
      });
      const started = await f.broker.begin({
        serverId: f.server.id,
        ...actor,
        redirectUri: "https://app.example.test/callback",
      });
      expect(started.status).toBe("authorization_required");
      if (started.status !== "authorization_required") throw new Error("Expected authorization");
      const authorization = new URL(started.authorizationUrl);
      expect(authorization.searchParams.get("scope")).toBe("chosen");
      expect(authorization.searchParams.get("prompt")).toBe("consent");
      if (stdio) expect(authorization.searchParams.get("resource")).toBeNull();
      if (rejection) {
        const warning = vi.spyOn(getLogger(), "warn").mockImplementation(() => {});
        await expect(
          f.broker.complete({
            sessionId: started.sessionId,
            state: started.sessionId,
            code: "synthetic-code",
            ...actor,
          }),
        ).rejects.toThrow("Could not complete MCP OAuth");
        expect(warning).toHaveBeenCalled();
        expect(JSON.stringify(warning.mock.calls)).toContain("Rejected [redacted]");
        expect(JSON.stringify(warning.mock.calls)).not.toContain("synthetic-client-secret");
        warning.mockRestore();
        return;
      }
      await (persisted ? f.restart() : f.broker).complete({
        sessionId: started.sessionId,
        state: started.sessionId,
        code: "synthetic-code",
        ...actor,
      });
      expect(f.material().oauthClient?.authorization_server).toBe("https://auth.example.test/");
      expect(f.material().oauth?.tokens?.access_token).toBe("synthetic-fresh-token");
      expect(requests.filter((request) => request.url.endsWith("/token"))).toHaveLength(1);
      expect(requests.some((request) => request.url.endsWith("/register"))).toBe(false);
      expect(await f.broker.summaryFor(f.server, actor)).toMatchObject({
        status: "connected",
        credential: true,
        clientId: "configured-client",
      });
      if (stdio) {
        expect(
          requests.every((request) => new URL(request.url).hostname === "auth.example.test"),
        ).toBe(true);
        expect(JSON.stringify(requests)).not.toContain("synthetic-static");
      }
    },
  );
});
