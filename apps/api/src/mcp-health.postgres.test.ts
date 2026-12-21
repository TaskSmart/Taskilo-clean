import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OAuthMaterial, StoredMcpOAuthProvider } from "@rakazo/adapters";
import {
  EncryptedSecretStore,
  McpOAuthBroker,
  McpReauthorizationRequiredError,
  recordMcpServerHealth,
} from "@rakazo/adapters";
import type { McpServer } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { asSystem, runAsTenant } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { createApp } from "./app.js";

const url = process.env.TASKILO_MCP_TEST_DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_mcp_"))
)
  throw new Error("MCP acceptance requires a disposable local taskilo_mcp_* database");

const SECRET = "synthetic-mcp-health-secret";
describe.skipIf(!url)("MCP health API and tenant isolation (PostgreSQL)", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  let owner: string, stranger: string;
  const dataDir = mkdtempSync(join(tmpdir(), "taskilo-mcp-health-"));
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let fail = false;
  let waitForList: Promise<void> | undefined;
  let listed = false;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const message = (await request.json()) as { method: string; id?: number };
    if (message.method === "tools/list") {
      listed = true;
      await waitForList;
      if (fail) throw new Error(`synthetic unavailable: ${SECRET}`);
    }
    if (message.id === undefined) return new Response(null, { status: 202 });
    const result =
      message.method === "initialize"
        ? {
            protocolVersion: "2025-03-26",
            capabilities: { tools: {} },
            serverInfo: { name: "offline-fixture", version: "1" },
          }
        : {
            tools: [
              {
                name: "read",
                inputSchema: { type: "object" },
                annotations: { readOnlyHint: true },
              },
            ],
          };
    return Response.json({ jsonrpc: "2.0", id: message.id, result });
  });
  async function request(cookie: string, method: string, body: unknown = {}) {
    return handles.app.request(`/rpc/${method}`, {
      method: "POST",
      headers: { cookie, origin: "http://127.0.0.1:5173", "content-type": "application/json" },
      body: JSON.stringify({ json: body }),
    });
  }
  async function rpc<T>(cookie: string, method: string, body: unknown = {}): Promise<T> {
    const response = await request(cookie, method, body);
    const payload = (await response.json()) as { json?: T };
    expect(response.status, JSON.stringify(payload)).toBe(200);
    return payload.json!;
  }
  async function signup(label: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:5173", "content-type": "application/json" },
      body: JSON.stringify({
        email: `${label}-${stamp}@example.test`,
        password: "password12",
        name: "MCP fixture",
      }),
    });
    expect(response.status).toBeLessThan(400);
    const token = response.headers
      .get("set-cookie")
      ?.match(/better-auth\.session_token=([^;]+)/)?.[1];
    expect(token).toBeTruthy();
    return `better-auth.session_token=${token}`;
  }
  async function create(label: string) {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: `fixture-${label}`,
      name: "MCP fixture",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test/mcp",
      headers: { Authorization: `Bearer ${SECRET}` },
    });
    await vi.waitFor(async () => {
      const rows = await rpc<McpServer[]>(owner, "mcp/servers/list");
      expect(rows.find((row) => row.id === server.id)?.health?.status).toBe("ok");
    });
    return server;
  }
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    const { createApp } = await import("./app.js");
    handles = await createApp({
      databaseUrl: url,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      remoteConnectors: {
        fetch: fetcher,
        resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
      },
    });
    owner = await signup("owner");
    stranger = await signup("stranger");
  });
  afterAll(async () => {
    await handles?.stop();
    vi.unstubAllEnvs();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("returns a saved server before its automatic probe completes", async () => {
    let release!: () => void;
    listed = false;
    const pendingResult = deferred<void>();
    release = pendingResult.resolve;
    waitForList = pendingResult.promise;
    try {
      const server = await rpc<McpServer>(owner, "mcp/servers/create", {
        slug: "automatic-pending",
        name: "Automatic probe",
        transport: "streamable_http",
        endpoint: "https://mcp.example.test/mcp",
      });
      expect(server.health?.status).toBe("unknown");
      await vi.waitFor(() => expect(listed).toBe(true));
      release();
      await vi.waitFor(async () => {
        const rows = await rpc<McpServer[]>(owner, "mcp/servers/list");
        expect(rows.find((row) => row.id === server.id)).toMatchObject({
          revision: server.revision,
          health: { status: "ok", toolCount: 1 },
        });
      });
    } finally {
      release();
      waitForList = undefined;
    }
  });

  it("records successful tool discovery without changing the configuration revision", async () => {
    const server = await create("success");
    expect(server.health?.status).toBe("unknown");
    const checked = await rpc<McpServer>(owner, "mcp/servers/test", { id: server.id });
    expect(checked).toMatchObject({
      revision: server.revision,
      health: { status: "ok", toolCount: 1, message: null },
    });
    expect(checked.health?.checkedAt).toBeTruthy();
    expect(JSON.stringify(checked)).not.toContain(SECRET);
  });

  it("refuses another tenant before contacting the server or loading its secrets", async () => {
    const server = await create("scope");
    const before = fetcher.mock.calls.length;
    const response = await request(stranger, "mcp/servers/test", { id: server.id });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(fetcher).toHaveBeenCalledTimes(before);
    const actor = await rpc<{ spaceId: string; userId: string }>(stranger, "me");
    await runAsTenant({ spaceId: actor.spaceId, userId: actor.userId }, () =>
      recordMcpServerHealth(
        handles.prisma,
        server.id,
        { status: "error", message: "cross-tenant write" },
        server.revision,
      ),
    );
    const row = await asSystem(
      handles.prisma,
      "MCP fixture inspection",
    ).mcpServer.findUniqueOrThrow({ where: { id: server.id } });
    expect(row.healthStatus).toBe("ok");
  });

  it("discards the health result of a probe whose configuration was edited", async () => {
    const server = await create("revision");
    let release!: () => void;
    listed = false;
    const pendingResult = deferred<void>();
    release = pendingResult.resolve;
    waitForList = pendingResult.promise;
    const pending = rpc<McpServer>(owner, "mcp/servers/test", { id: server.id });
    try {
      await vi.waitFor(() => expect(listed).toBe(true));
      const edited = await rpc<McpServer>(owner, "mcp/servers/update", {
        id: server.id,
        config: {
          slug: server.slug,
          name: "New configuration",
          enabled: false,
          transport: "streamable_http",
          endpoint: server.endpoint,
          credentialUpdate: "keep",
        },
      });
      expect(edited.revision).toBe(server.revision + 1);
      release();
      expect(await pending).toMatchObject({
        revision: edited.revision,
        health: { status: "unknown", checkedAt: null },
      });
    } finally {
      release();
      waitForList = undefined;
      await pending;
    }
  });

  it("redacts credential-bearing transport failures from stored and returned diagnostics", async () => {
    const server = await create("failure");
    fail = true;
    try {
      const checked = await rpc<McpServer>(owner, "mcp/servers/test", { id: server.id });
      expect(checked.health?.status).toBe("error");
      expect(JSON.stringify(checked)).not.toContain(SECRET);
      const row = await asSystem(
        handles.prisma,
        "MCP fixture inspection",
      ).mcpServer.findUniqueOrThrow({ where: { id: server.id } });
      expect(row.healthMessage).not.toContain(SECRET);
    } finally {
      fail = false;
    }
  });

  it("encrypts launch arguments and credential documents while exposing only presence metadata", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "encrypted-launch",
      name: "Private launch",
      transport: "stdio",
      command: "node",
      args: ["--token", "synthetic-private-argument"],
      files: { AUTH_FILE: "synthetic-private-document" },
    });
    expect(server).toMatchObject({ args: [], hasArgs: true, fileKeys: ["AUTH_FILE"] });
    const system = asSystem(handles.prisma, "MCP fixture inspection");
    const row = await system.mcpServer.findUniqueOrThrow({
      where: { id: server.id },
      include: { secret: true },
    });
    expect(row.args).toEqual([]);
    expect(row.files).toEqual({ AUTH_FILE: true });
    expect(row.secret).toBeTruthy();
    for (const value of ["synthetic-private-argument", "synthetic-private-document"])
      expect(JSON.stringify({ server, row })).not.toContain(value);
    const edited = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: {
        slug: server.slug,
        name: "Renamed private launch",
        transport: "stdio",
        command: "node",
        credentialUpdate: "keep",
      },
    });
    expect(edited).toMatchObject({ hasArgs: true, args: [], fileKeys: ["AUTH_FILE"] });
    expect((await system.mcpServer.findUniqueOrThrow({ where: { id: server.id } })).secretId).toBe(
      row.secretId,
    );
    const cleared = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: {
        slug: server.slug,
        name: server.name,
        transport: "stdio",
        command: "node",
        credentialUpdate: "clear",
      },
    });
    expect(cleared).toMatchObject({ hasArgs: true, fileKeys: [] });
    const changed = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: {
        slug: server.slug,
        name: server.name,
        transport: "stdio",
        command: "different-command",
        credentialUpdate: "keep",
      },
    });
    expect(changed).toMatchObject({ hasArgs: false, hasSecret: false, fileKeys: [] });
  });

  it("masks legacy arguments and moves them into the encrypted store on the next save", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "legacy-launch",
      name: "Legacy",
      transport: "stdio",
      command: "node",
    });
    const system = asSystem(handles.prisma, "MCP legacy fixture");
    await system.mcpServer.update({
      where: { id: server.id },
      data: { args: ["--secret", "synthetic-legacy-argument"], hasArgs: false },
    });
    const listed = (await rpc<McpServer[]>(owner, "mcp/servers/list")).find(
      (row) => row.id === server.id,
    );
    expect(listed).toMatchObject({ args: [], hasArgs: true });
    expect(JSON.stringify(listed)).not.toContain("synthetic-legacy-argument");
    const edited = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: {
        slug: server.slug,
        name: "Legacy renamed",
        transport: "stdio",
        command: "node",
        credentialUpdate: "keep",
      },
    });
    expect(edited).toMatchObject({ hasArgs: true, args: [] });
    const row = await system.mcpServer.findUniqueOrThrow({
      where: { id: server.id },
      include: { secret: true },
    });
    expect(row.args).toEqual([]);
    expect(row.secret).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain("synthetic-legacy-argument");
  });

  it("preserves argument-only and file-only secrets through OAuth disconnect", async () => {
    for (const [slug, launch] of [
      ["disconnect-args", { args: ["--token", "synthetic-disconnect-argument"] }],
      ["disconnect-files", { files: { AUTH_FILE: "synthetic-disconnect-document" } }],
    ] as const) {
      const server = await rpc<McpServer>(owner, "mcp/servers/create", {
        slug,
        name: "Disconnect fixture",
        transport: "stdio",
        command: "node",
        ...launch,
      });
      await rpc(owner, "mcp/oauth/disconnect", { serverId: server.id });
      const row = await asSystem(
        handles.prisma,
        "MCP disconnect inspection",
      ).mcpServer.findUniqueOrThrow({ where: { id: server.id }, include: { secret: true } });
      expect(row.secret).toBeTruthy();
      expect(row.args).toEqual([]);
      const listed = (await rpc<McpServer[]>(owner, "mcp/servers/list")).find(
        (item) => item.id === server.id,
      );
      expect(listed).toMatchObject({
        hasSecret: true,
        hasArgs: "args" in launch,
        fileKeys: "files" in launch ? ["AUTH_FILE"] : [],
      });
      expect(JSON.stringify({ row, listed })).not.toContain("synthetic-disconnect-");
    }
  });
  it("retains an invisible reset marker across static clearing and destination changes", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "empty-reset",
      name: "Reset marker",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test/mcp",
    });
    await rpc(owner, "mcp/oauth/disconnect", { serverId: server.id });
    const system = asSystem(handles.prisma, "MCP reset marker inspection");
    let prior = await system.mcpServer.findUniqueOrThrow({ where: { id: server.id } });
    expect(prior.secretId).toBeTruthy();
    for (const endpoint of [
      server.endpoint!,
      "https://different.example.test/mcp",
      server.endpoint!,
    ]) {
      const updated = await rpc<McpServer>(owner, "mcp/servers/update", {
        id: server.id,
        config: {
          slug: server.slug,
          name: server.name,
          transport: "streamable_http",
          endpoint,
          credentialUpdate: "clear",
        },
      });
      expect(updated).toMatchObject({ hasSecret: false, oauthStatus: "none" });
      const row = await system.mcpServer.findUniqueOrThrow({ where: { id: server.id } });
      expect(row.secretId).toBeTruthy();
      expect(row.secretId).not.toBe(prior.secretId);
      prior = row;
    }
    const listed = (await rpc<McpServer[]>(owner, "mcp/servers/list")).find(
      (item) => item.id === server.id,
    );
    expect(listed).toMatchObject({ hasSecret: false, oauthStatus: "none" });
  });
  it("serializes rotating OAuth refresh across independent brokers and preserves the new grant during stale writes", async () => {
    const server = await create("shared-refresh");
    const { spaceId, userId } = await rpc<{ spaceId: string; userId: string }>(owner, "me");
    const actor = { spaceId, userId };
    const store = new EncryptedSecretStore("synthetic-shared-refresh-key");
    const issuer = "https://issuer.example.test/";
    const original: OAuthMaterial = {
      env: { AUTH: "{{oauth.access_token}}" },
      oauthClient: { client_id: "synthetic-client", authorization_server: issuer },
      oauth: {
        tokens: {
          access_token: "synthetic-access-1",
          refresh_token: "synthetic-refresh-1",
          token_type: "bearer",
          expires_in: 3600,
        },
        obtainedAt: Date.now() - 3_600_000,
        discoveryState: {
          authorizationServerUrl: issuer,
          authorizationServerMetadata: {
            issuer,
            authorization_endpoint: `${issuer}authorize`,
            token_endpoint: `${issuer}token`,
            response_types_supported: ["code"],
          },
        },
      },
    };
    const stored = await store.put(JSON.stringify(original), {
      ...actor,
      operationId: "shared-refresh-fixture",
      traceId: "shared-refresh-fixture",
      signal: new AbortController().signal,
    });
    const fetchToken = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(request.url).toBe(`${issuer}token`);
      expect(new URLSearchParams(await request.text()).get("refresh_token")).toBe(
        "synthetic-refresh-1",
      );
      return Response.json({
        access_token: "synthetic-access-2",
        refresh_token: "synthetic-refresh-2",
        token_type: "bearer",
        expires_in: 3600,
      });
    });
    await runAsTenant(actor, async () => {
      await handles.prisma.secret.create({
        data: { id: stored.id, ciphertext: stored.ciphertext, ...actor, kind: "mcp" },
      });
      const row = await handles.prisma.mcpServer.update({
        where: { id: server.id },
        data: { secretId: stored.id },
      });
      const makeBroker = () =>
        new McpOAuthBroker(handles.prisma, store, {
          fetch: fetchToken,
          resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
        });
      const first = (await makeBroker().providerFor(row, actor)) as StoredMcpOAuthProvider;
      const second = (await makeBroker().providerFor(row, actor)) as StoredMcpOAuthProvider;
      const stale = (await makeBroker().providerFor(row, actor)) as StoredMcpOAuthProvider;
      const staleClear = (await makeBroker().providerFor(row, actor)) as StoredMcpOAuthProvider;
      try {
        const [a, b] = await Promise.all([first.tokens(), second.tokens()]);
        expect(a).toEqual(b);
        expect(a?.refresh_token).toBe("synthetic-refresh-2");
        expect(fetchToken).toHaveBeenCalledOnce();
        await stale.saveDiscoveryState(original.oauth!.discoveryState!);
        await staleClear.invalidateCredentials("tokens");
        const latest = await handles.prisma.mcpServer.findUniqueOrThrow({
          where: { id: server.id },
          include: { secret: true },
        });
        const accepted = JSON.parse(await store.load(latest.secret!.ciphertext, latest.secret!.id));
        expect(accepted).toMatchObject({ env: original.env, oauth: { tokens: a } });
        expect(latest.secret!.ciphertext).not.toContain("synthetic-refresh-2");
        await makeBroker().disconnect({ serverId: server.id, ...actor });
        await expect(
          first.wrapFetch(fetchToken)(`${issuer}token`, {
            method: "POST",
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: "synthetic-refresh-2",
            }),
          }),
        ).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
        expect(fetchToken).toHaveBeenCalledOnce();
      } finally {
        const latest = await handles.prisma.mcpServer.findUnique({ where: { id: server.id } });
        await handles.prisma.mcpServer.deleteMany({ where: { id: server.id } });
        await handles.prisma.secret.deleteMany({
          where: { id: { in: [stored.id, ...(latest?.secretId ? [latest.secretId] : [])] } },
        });
      }
    });
  });

  it("fences a previously loaded provider through real encrypted storage and tenant transactions", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "grant-reset",
      name: "Grant reset",
      transport: "stdio",
      command: "node",
    });
    const { spaceId, userId } = await rpc<{ spaceId: string; userId: string }>(owner, "me");
    const actor = { spaceId, userId };
    const store = new EncryptedSecretStore("synthetic-grant-fence-encryption-key");
    const material = {
      args: ["--read"],
      files: { AUTH_FILE: "synthetic-preserved-document" },
      oauth: { tokens: { access_token: "synthetic-old-grant", token_type: "bearer" } },
    };
    const stored = await store.put(JSON.stringify(material), {
      ...actor,
      operationId: "grant-fixture",
      traceId: "grant-fixture",
      signal: new AbortController().signal,
    });
    await runAsTenant(actor, async () => {
      await handles.prisma.secret.create({
        data: { id: stored.id, ciphertext: stored.ciphertext, ...actor, kind: "mcp" },
      });
      const row = await handles.prisma.mcpServer.update({
        where: { id: server.id },
        data: { secretId: stored.id },
      });
      const broker = new McpOAuthBroker(handles.prisma, store);
      try {
        const provider = await broker.providerFor(row, actor);
        expect(provider).toBeTruthy();
        await broker.disconnect({ serverId: server.id, ...actor });
        await expect(
          provider!.saveTokens({ access_token: "synthetic-late-grant", token_type: "bearer" }),
        ).rejects.toBeInstanceOf(McpReauthorizationRequiredError);
        const latest = await handles.prisma.mcpServer.findUniqueOrThrow({
          where: { id: server.id },
          include: { secret: true },
        });
        expect(latest.secret).toBeTruthy();
        const accepted = JSON.parse(await store.load(latest.secret!.ciphertext, latest.secret!.id));
        expect(accepted).toEqual({
          args: material.args,
          files: material.files,
          oauthGeneration: 1,
        });
        expect(latest.secret!.ciphertext).not.toContain("synthetic-preserved-document");
        expect(await broker.summaryFor(latest, actor)).toEqual({
          status: "none",
          credential: true,
          clientId: null,
          hasBearerToken: false,
        });
      } finally {
        const latest = await handles.prisma.mcpServer.findUnique({ where: { id: server.id } });
        await handles.prisma.mcpServer.deleteMany({ where: { id: server.id } });
        await handles.prisma.secret.deleteMany({
          where: { id: { in: [stored.id, ...(latest?.secretId ? [latest.secretId] : [])] } },
        });
      }
    });
  });
  it("persists stdio issuers and templates without exposing private client material", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "stdio-oauth-client",
      name: "Host OAuth",
      transport: "stdio",
      command: "node",
      env: { AUTH: "Bearer {{oauth.access_token}}" },
      files: { AUTH_FILE: '{"token":"{{oauth.access_token}}"}' },
      oauthClient: {
        clientId: "stdio-client",
        clientSecret: "synthetic-stdio-client-secret",
        authorizationServer: "https://issuer.example.test",
      },
    });
    expect(server).toMatchObject({
      oauthClientId: "stdio-client",
      oauthAuthorizationServer: "https://issuer.example.test/",
      oauthStatus: "reconnect",
      envKeys: ["AUTH"],
      fileKeys: ["AUTH_FILE"],
    });
    const system = asSystem(handles.prisma, "MCP stdio client inspection");
    const row = await system.mcpServer.findUniqueOrThrow({
      where: { id: server.id },
      include: { secret: true },
    });
    expect(JSON.stringify({ row, server })).not.toContain("synthetic-stdio-client-secret");
    expect(JSON.stringify({ row, server })).not.toContain("{{oauth.access_token}}");
    const config = {
      slug: server.slug,
      name: server.name,
      transport: "stdio",
      command: "node",
      credentialUpdate: "keep",
      oauthClient: { clientId: "stdio-client", authorizationServer: "https://issuer.example.test" },
    };
    const kept = await rpc<McpServer>(owner, "mcp/servers/update", { id: server.id, config });
    expect(kept).toHaveProperty("oauthAuthorizationServer", "https://issuer.example.test/");
    expect((await system.mcpServer.findUniqueOrThrow({ where: { id: server.id } })).secretId).toBe(
      row.secretId,
    );
    const changed = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: {
        ...config,
        oauthClient: {
          ...config.oauthClient,
          authorizationServer: "https://new-issuer.example.test",
        },
      },
    });
    expect(changed).toMatchObject({
      oauthAuthorizationServer: "https://new-issuer.example.test/",
      envKeys: ["AUTH"],
      fileKeys: ["AUTH_FILE"],
      oauthStatus: "reconnect",
    });
  });

  it("encrypts registered clients, preserves masked fields and rejects another tenant's edits", async () => {
    const server = await rpc<McpServer>(owner, "mcp/servers/create", {
      slug: "registered-client",
      name: "Registered client",
      transport: "streamable_http",
      endpoint: "https://mcp.example.test/mcp",
      oauthClient: {
        clientId: "public-client-id",
        clientSecret: "synthetic-private-client-secret",
        scope: "private-scope",
        authorizationParams: "prompt=consent",
      },
    });
    expect(server).toMatchObject({
      oauthClientId: "public-client-id",
      oauthStatus: "reconnect",
      hasSecret: true,
    });
    const system = asSystem(handles.prisma, "MCP registered client inspection");
    const original = await system.mcpServer.findUniqueOrThrow({
      where: { id: server.id },
      include: { secret: true },
    });
    for (const hidden of ["synthetic-private-client-secret", "private-scope", "prompt=consent"])
      expect(JSON.stringify({ server, original })).not.toContain(hidden);
    const config = {
      slug: server.slug,
      name: server.name,
      transport: "streamable_http",
      endpoint: server.endpoint!,
      credentialUpdate: "keep",
      oauthClient: { clientId: "public-client-id" },
    };
    const denied = await request(stranger, "mcp/servers/update", { id: server.id, config });
    expect(denied.status).toBeGreaterThanOrEqual(400);
    const kept = await rpc<McpServer>(owner, "mcp/servers/update", { id: server.id, config });
    expect(kept).toMatchObject({ oauthClientId: "public-client-id", oauthStatus: "reconnect" });
    expect((await system.mcpServer.findUniqueOrThrow({ where: { id: server.id } })).secretId).toBe(
      original.secretId,
    );
    const removed = await rpc<McpServer>(owner, "mcp/servers/update", {
      id: server.id,
      config: { ...config, oauthClient: null },
    });
    expect(removed).toMatchObject({ oauthClientId: null, oauthStatus: "none", hasSecret: false });
    const row = await system.mcpServer.findUniqueOrThrow({
      where: { id: server.id },
      include: { secret: true },
    });
    expect(row.secretId).toBeTruthy();
    expect(row.secretId).not.toBe(original.secretId);
    const listed = (await rpc<McpServer[]>(owner, "mcp/servers/list")).find(
      (item) => item.id === server.id,
    );
    expect(listed).toMatchObject({ oauthClientId: null, oauthStatus: "none", hasSecret: false });
  });
});
