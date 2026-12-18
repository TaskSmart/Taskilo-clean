import type { OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it, vi } from "vitest";
import type { OAuthMaterial, StoredMcpOAuthProvider } from "./mcp/mcp-oauth.js";
import {
  McpOAuthBroker,
  McpReauthorizationRequiredError,
  oauthMaterialSecrets,
} from "./mcp/mcp-oauth.js";
import { McpSession } from "./mcp/mcp-transport.js";
import { McpOAuthServerMismatchError } from "./mcp-oauth-client.js";
import { InMemoryRealtimeFanout } from "./notifications/realtime.js";
import { ComposedSecretStore, holdSecretNotifications } from "./secrets/secret-store-factory.js";
import { EncryptedSecretStore } from "./secrets/secrets.js";

const actor = { spaceId: "space", userId: "owner" };
const issuer = "https://auth.example.test/";
const endpoint = "https://mcp.example.test/mcp";
function grant(expired = true): OAuthMaterial {
  return {
    args: ["--token=synthetic-static-secret"],
    files: { CONFIG: '{"token":"{{oauth.access_token}}"}' },
    oauthClient: {
      client_id: "client",
      client_secret: "synthetic-client-secret",
      authorization_server: issuer,
    },
    oauth: {
      redirectUri: "https://app.example.test/callback",
      tokens: {
        access_token: "synthetic-access-1",
        refresh_token: "synthetic-refresh-1",
        token_type: "bearer",
        expires_in: 3600,
        issuer,
      },
      obtainedAt: Date.now() - (expired ? 3_600_000 : 0),
      discoveryState: {
        authorizationServerUrl: issuer,
        authorizationServerMetadata: {
          token_endpoint: `${issuer}token`,
        } as OAuthDiscoveryState["authorizationServerMetadata"],
      },
    },
  };
}

/** Independent brokers share only transactional storage and a rotating issuer. */
function fixture(initial = grant(), stdio = false) {
  let sequence = 0;
  let server = {
    id: "server",
    endpoint: stdio ? null : endpoint,
    transport: stdio ? "stdio" : "streamable_http",
    secretId: "initial" as string | null,
    enabled: true,
  };
  let rows = new Map([["initial", { id: "initial", ciphertext: "initial-ref" }]]);
  const blobs = new Map([["initial-ref", JSON.stringify(initial)]]);
  let tail = Promise.resolve();
  let commitFailures = 0;
  let afterFailure: (() => Promise<void>) | undefined;
  let active = false;
  const secret = {
    findUnique: vi.fn(async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null),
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
        [...rows.values()].filter((r) => r.ciphertext === where.ciphertext).length,
    ),
  };
  const mcpServer = {
    findFirst: vi.fn(
      async ({ where }: { where: { userId?: string; spaceId?: string; enabled?: boolean } }) =>
        (where.userId && where.userId !== actor.userId) ||
        (where.spaceId && where.spaceId !== actor.spaceId) ||
        (where.enabled !== undefined && where.enabled !== server.enabled)
          ? null
          : { ...server },
    ),
    update: vi.fn(async ({ data }: { data: { secretId?: string | null } }) => {
      if (data.secretId !== undefined) server.secretId = data.secretId;
      return { ...server };
    }),
  };
  const tx = { secret, mcpServer, $executeRaw: vi.fn(), $queryRaw: vi.fn() };
  const zero = { count: async () => 0 };
  const prisma = {
    ...tx,
    botSecret: zero,
    vaultCredential: zero,
    integrationProviderConfig: zero,
    mcpOAuthSession: { deleteMany: async () => ({ count: 0 }) },
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<unknown>) => {
      const previous = tail;
      let release!: () => void;
      const pendingResult = deferred<void>();
      release = pendingResult.resolve;
      tail = pendingResult.promise;
      await previous;
      active = true;
      const oldServer = { ...server },
        oldRows = new Map(rows);
      let failed = false;
      try {
        const result = await work(tx);
        if (commitFailures && server.secretId !== oldServer.secretId) {
          commitFailures--;
          failed = true;
          throw new Error("synthetic commit failure");
        }
        return result;
      } catch (error) {
        server = oldServer;
        rows = oldRows;
        throw error;
      } finally {
        active = false;
        release();
        if (failed && afterFailure) {
          const next = afterFailure;
          afterFailure = undefined;
          await next();
        }
      }
    }),
  };
  const secrets = {
    load: vi.fn(async (ref: string) => blobs.get(ref)!),
    put: vi.fn(async (text: string) => {
      const id = `prepared-${++sequence}`,
        ciphertext = `ref-${id}`;
      blobs.set(ciphertext, text);
      return { id, ciphertext };
    }),
    delete: vi.fn(async (ref: string) => {
      blobs.delete(ref);
    }),
  };
  const network = vi.fn<typeof fetch>(async (input, init) => {
    expect(active).toBe(true);
    const request = new Request(input, init);
    expect(new URL(request.url).hostname).toBe("auth.example.test");
    const body = new URLSearchParams(await request.text());
    expect(body.get("refresh_token")).toBe("synthetic-refresh-1");
    return Response.json({
      access_token: "synthetic-access-2",
      refresh_token: "synthetic-refresh-2",
      token_type: "bearer",
      expires_in: 3600,
    });
  });
  const makeBroker = () =>
    new McpOAuthBroker(prisma as never, secrets as never, {
      fetch: network,
      resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
    });
  const material = (): OAuthMaterial =>
    JSON.parse(blobs.get(rows.get(server.secretId!)!.ciphertext)!);
  const provider = async (context = actor, loaded?: { material: OAuthMaterial }) => {
    const broker = makeBroker();
    return (await broker.providerFor({ ...server }, context, loaded)) as StoredMcpOAuthProvider;
  };
  return {
    provider,
    network,
    prisma,
    secrets,
    material,
    mutate: (change: (m: OAuthMaterial) => void) => {
      const m = material();
      change(m);
      blobs.set(rows.get(server.secretId!)!.ciphertext, JSON.stringify(m));
    },
    disable: () => {
      server.enabled = false;
    },
    move: () => {
      server.endpoint = "https://changed.example.test/mcp";
    },
    failCommits: (count: number, next?: () => Promise<void>) => {
      commitFailures = count;
      afterFailure = next;
    },
    disconnect: () => makeBroker().disconnect({ serverId: server.id, ...actor }),
  };
}

function sdkRefresh(provider: StoredMcpOAuthProvider, held = "synthetic-refresh-1") {
  return provider.wrapFetch(vi.fn<typeof fetch>())(`${issuer}token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: held }),
  });
}

describe("MCP shared rotating refresh", () => {
  it("adopts a refreshed access token when the issuer keeps its refresh token", async () => {
    const f = fixture();
    const first = await f.provider(),
      second = await f.provider();
    f.network.mockResolvedValueOnce(
      Response.json({
        access_token: "nonrotating-access-2",
        token_type: "bearer",
        expires_in: 3600,
      }),
    );
    await first.tokens();
    expect((await second.tokens())?.access_token).toBe("nonrotating-access-2");
    expect(f.network).toHaveBeenCalledOnce();
  });

  it.each(["verifier", "tokens"])(
    "stale access-only %s writes preserve a newer authorization",
    async (scope) => {
      const initial = grant(false);
      delete initial.oauth!.tokens!.refresh_token;
      const f = fixture(initial);
      const stale = await f.provider();
      f.mutate((m) => {
        m.oauth!.tokens!.access_token = "new-access-only-authorization";
      });
      if (scope === "tokens") await stale.invalidateCredentials("tokens");
      else await stale.saveCodeVerifier("stale-verifier");
      expect(f.material().oauth?.tokens?.access_token).toBe("new-access-only-authorization");
      expect((await stale.tokens())?.access_token).toBe("new-access-only-authorization");
      expect(f.network).not.toHaveBeenCalled();
    },
  );

  it("adopts an access-only authorization that wins an old token's rejection", async () => {
    const initial = grant(false);
    delete initial.oauth!.tokens!.refresh_token;
    const f = fixture(initial);
    const provider = await f.provider();
    f.mutate((m) => {
      m.oauth!.tokens!.access_token = "new-access-only-authorization";
    });
    await provider.replaceRejectedToken();
    expect((await provider.tokens())?.access_token).toBe("new-access-only-authorization");
    expect(f.network).not.toHaveBeenCalled();
  });

  it.each([false, true])("refreshes once across concurrent brokers (stdio=%s)", async (stdio) => {
    const f = fixture(grant(), stdio);
    const first = await f.provider(),
      second = await f.provider();
    const [a, b] = await Promise.all([first.tokens(), second.tokens()]);
    expect(a).toEqual(b);
    expect(a?.refresh_token).toBe("synthetic-refresh-2");
    expect(f.network).toHaveBeenCalledOnce();
    expect(f.material()).toMatchObject({
      args: grant().args,
      files: grant().files,
      oauth: { tokens: a },
    });
    expect(f.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10_000,
      timeout: 60_000,
    });
  });

  it("adopts a short-lived rotated grant without another refresh", async () => {
    const f = fixture();
    const first = await f.provider(),
      second = await f.provider();
    f.network.mockResolvedValueOnce(
      Response.json({
        access_token: "short-access",
        refresh_token: "short-refresh",
        token_type: "bearer",
        expires_in: 30,
      }),
    );
    await first.tokens();
    expect((await second.tokens())?.refresh_token).toBe("short-refresh");
    expect(f.network).toHaveBeenCalledOnce();
  });

  it("coordinates SDK refresh before stated expiry and skips duplicate SDK persistence", async () => {
    const f = fixture(grant(false));
    const first = await f.provider(),
      second = await f.provider();
    const responses = await Promise.all([sdkRefresh(first), sdkRefresh(second)]);
    const tokens = await responses[0]!.json();
    expect(responses.every((r) => r.ok)).toBe(true);
    expect(f.network).toHaveBeenCalledOnce();
    const writes = f.secrets.put.mock.calls.length;
    await first.saveTokens(tokens);
    expect(f.secrets.put).toHaveBeenCalledTimes(writes);
    expect((await sdkRefresh(first)).status).toBe(200);
    expect(f.network).toHaveBeenCalledOnce();
  });

  it("routes real SDK 401 refreshes through the shared broker lock", async () => {
    const f = fixture(grant(false));
    const first = await f.provider(),
      second = await f.provider();
    const headers: string[] = [];
    const fetchMcp = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(new URL(request.url).hostname).toBe("mcp.example.test");
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const authorization = request.headers.get("authorization") ?? "";
      headers.push(authorization);
      if (authorization === "Bearer synthetic-access-1")
        return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
      const message = (await request.json()) as { method: string; id?: number };
      if (message.id === undefined) return new Response(null, { status: 202 });
      return Response.json({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          serverInfo: { name: "offline", version: "1" },
        },
      });
    });
    const sessions = [new McpSession(), new McpSession()];
    try {
      await Promise.all(
        sessions.map((session, index) =>
          session.connectRemote({
            url: endpoint,
            authProvider: index ? second : first,
            fallbackToSse: false,
            network: {
              fetch: fetchMcp,
              resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
            },
          }),
        ),
      );
      expect(f.network).toHaveBeenCalledOnce();
      expect(headers).toContain("Bearer synthetic-access-1");
      expect(headers).toContain("Bearer synthetic-access-2");
      expect(f.material().oauth?.tokens?.issuer).toBe(issuer);
    } finally {
      await Promise.all(sessions.map((session) => session.close()));
    }
  });

  it.each(["discovery", "verifier", "tokens", "all"] as const)(
    "stale %s writes preserve the rotated grant",
    async (scope) => {
      const f = fixture();
      const first = await f.provider(),
        stale = await f.provider();
      await first.tokens();
      if (scope === "discovery") await stale.saveDiscoveryState({ authorizationServerUrl: issuer });
      else if (scope === "verifier") await stale.saveCodeVerifier("synthetic-pkce");
      else await stale.invalidateCredentials(scope);
      expect(f.material().oauth?.tokens?.refresh_token).toBe("synthetic-refresh-2");
      expect((await stale.tokens())?.refresh_token).toBe("synthetic-refresh-2");
      expect(f.network).toHaveBeenCalledOnce();
    },
  );

  it("preserves a newer authorization's client and discovery during stale metadata writes", async () => {
    const initial = grant();
    delete initial.oauthClient;
    initial.oauth!.clientInformation = { client_id: "old-dynamic-client" };
    const f = fixture(initial);
    const stale = await f.provider();
    f.mutate((m) => {
      m.oauth!.tokens = {
        access_token: "new-authorization",
        refresh_token: "new-authorization-refresh",
        token_type: "bearer",
      };
      m.oauth!.clientInformation = { client_id: "new-dynamic-client", issuer };
      m.oauth!.discoveryState = {
        authorizationServerUrl: issuer,
        resourceMetadataUrl: "https://mcp.example.test/new-metadata",
      };
    });
    await stale.saveCodeVerifier("stale-verifier");
    expect(f.material().oauth).toMatchObject({
      clientInformation: { client_id: "new-dynamic-client" },
      discoveryState: { resourceMetadataUrl: "https://mcp.example.test/new-metadata" },
    });
    await stale.saveClientInformation({ client_id: "new-dynamic-client", issuer });
    expect(f.material().oauth?.discoveryState?.resourceMetadataUrl).toBe(
      "https://mcp.example.test/new-metadata",
    );
  });

  it("clears only the currently rejected grant and lets other processes adopt the clear", async () => {
    const f = fixture();
    const first = await f.provider(),
      second = await f.provider();
    f.network.mockResolvedValueOnce(Response.json({ error: "invalid_grant" }, { status: 400 }));
    expect(await first.tokens()).toBeUndefined();
    expect(await second.tokens()).toBeUndefined();
    expect(f.network).toHaveBeenCalledOnce();
    expect(f.material()).toMatchObject({
      args: grant().args,
      files: grant().files,
      oauthClient: grant().oauthClient,
    });
    expect((await sdkRefresh(second)).status).toBe(400);
  });

  it("preserves a usable grant on transient failure and returns 503 to the SDK", async () => {
    const f = fixture(grant(false));
    const provider = await f.provider();
    f.network.mockRejectedValue(new Error("synthetic temporary failure"));
    expect((await sdkRefresh(provider)).status).toBe(503);
    expect((await provider.tokens())?.refresh_token).toBe("synthetic-refresh-1");
    expect(f.material().oauth?.tokens?.refresh_token).toBe("synthetic-refresh-1");
  });

  it.each(["generation", "client", "issuer", "tokenIssuer", "disabled", "endpoint"])(
    "refuses a stale %s before outbound refresh",
    async (change) => {
      const f = fixture();
      const provider = await f.provider();
      if (change === "generation")
        f.mutate((m) => {
          m.oauthGeneration = 1;
        });
      if (change === "client")
        f.mutate((m) => {
          m.oauthClient!.client_id = "other-client";
        });
      if (change === "issuer")
        f.mutate((m) => {
          m.oauthClient!.authorization_server = "https://other.example.test/";
        });
      if (change === "tokenIssuer")
        f.mutate((m) => {
          m.oauth!.tokens!.issuer = "https://other.example.test/";
        });
      if (change === "disabled") f.disable();
      if (change === "endpoint") f.move();
      await expect(provider.tokens()).rejects.toSatisfy(
        (e: unknown) =>
          e instanceof McpReauthorizationRequiredError || e instanceof McpOAuthServerMismatchError,
      );
      expect(f.network).not.toHaveBeenCalled();
      expect(await provider.tokens()).toBeUndefined();
    },
  );

  it("stores an already-rotated token after a transient commit failure", async () => {
    const f = fixture();
    f.failCommits(1);
    const provider = await f.provider();
    expect((await provider.tokens())?.refresh_token).toBe("synthetic-refresh-2");
    expect(f.material().oauth?.tokens?.refresh_token).toBe("synthetic-refresh-2");
    expect(f.network).toHaveBeenCalledOnce();
    expect(f.secrets.delete).toHaveBeenCalled();
  });

  it("lets disconnect win a failed refresh commit", async () => {
    const f = fixture();
    f.failCommits(1, async () => {
      await f.disconnect();
    });
    const provider = await f.provider();
    await expect(provider.tokens()).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
    expect(f.material().oauth).toBeUndefined();
    expect(f.material().oauthGeneration).toBe(1);
    expect(f.network).toHaveBeenCalledOnce();
  });

  it("never exposes an uncommitted rotated grant after persistent storage failures", async () => {
    const f = fixture();
    f.failCommits(10);
    const provider = await f.provider();
    const response = await sdkRefresh(provider);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("synthetic-access-2");
    expect(f.material().oauth?.tokens?.refresh_token).toBe("synthetic-refresh-1");
    expect(f.network).toHaveBeenCalledOnce();
  });

  it("retains uncommitted token values for redacting storage failures", async () => {
    const f = fixture();
    const loaded = { material: grant() };
    const provider = await f.provider(actor, loaded);
    f.secrets.put.mockRejectedValue(new Error("synthetic-access-2"));
    expect((await sdkRefresh(provider)).status).toBe(503);
    expect(oauthMaterialSecrets(loaded.material)).toEqual(
      expect.arrayContaining([
        "synthetic-access-1",
        "synthetic-refresh-1",
        "synthetic-access-2",
        "synthetic-refresh-2",
      ]),
    );
    expect(f.material().oauth?.tokens?.refresh_token).toBe("synthetic-refresh-1");
  });

  it.each([false, true])(
    "defers nested publication until the transaction releases (failure=%s)",
    async (failure) => {
      const fanout = new InMemoryRealtimeFanout();
      let locked = false;
      const publish = vi.spyOn(fanout, "publish").mockImplementation(async () => {
        expect(locked).toBe(false);
      });
      const store = new ComposedSecretStore(
        new EncryptedSecretStore("synthetic-key"),
        undefined,
        fanout,
      );
      await store.start();
      try {
        const work = holdSecretNotifications(async () => {
          locked = true;
          try {
            const context = {
              ...actor,
              operationId: "test",
              traceId: "test",
              signal: new AbortController().signal,
            };
            await store.put("synthetic-first", context);
            await holdSecretNotifications(() => store.put("synthetic-second", context));
            expect(publish).not.toHaveBeenCalled();
            if (failure) throw new Error("synthetic transaction rollback");
          } finally {
            locked = false;
          }
        });
        if (failure) await expect(work).rejects.toThrow("rollback");
        else await work;
        expect(publish).toHaveBeenCalledTimes(2);
      } finally {
        await store.close();
        await fanout.close();
      }
    },
  );

  it("keeps old and new token values redacted for in-flight results", async () => {
    const material = grant();
    const f = fixture(material);
    const provider = await f.provider();
    await provider.tokens();
    // A directly constructed runtime material is observed through the same helper.
    const loaded = { material: structuredClone(material) };
    const broker = new McpOAuthBroker(f.prisma as never, f.secrets as never, {
      fetch: f.network,
      resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
    });
    const stale = await broker.providerFor(
      { id: "server", endpoint, secretId: "initial" },
      actor,
      loaded,
    );
    await stale!.tokens();
    expect(oauthMaterialSecrets(loaded.material)).toEqual(
      expect.arrayContaining([
        "synthetic-access-1",
        "synthetic-refresh-1",
        "synthetic-access-2",
        "synthetic-refresh-2",
      ]),
    );
  });
});
