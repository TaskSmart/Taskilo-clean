import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { createApp } from "@rakazo/api/app";
import type { CapabilityInstall, PluginMarketplaceCatalog, PluginPreview } from "@rakazo/contracts";
import { asSystem, describeRowSecurity, drainUnscopedDatabaseAccess } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  MARKETPLACE_FIXTURE_SOURCE,
  PluginMarketplaceFixture,
} from "./plugin-marketplace-fixture.js";

const url = process.env.TASKILO_MARKETPLACE_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_marketplace_"))
)
  throw new Error("Requires a disposable local taskilo_marketplace_ database");
const postgres = url ? describe : describe.skip;
postgres("marketplace through the actual authenticated API", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  let owner: string, stranger: string;
  let privateEndpoint = false;
  const users: string[] = [],
    organizations: string[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), "taskilo-marketplace-api-"));
  const fixture = new PluginMarketplaceFixture(async () => {
    throw new Error("Live networking is disabled in marketplace acceptance");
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
        email: `plugin-${label}-${Date.now()}@example.test`,
        name: "Marketplace fixture",
        password: "password12",
      }),
    });
    expect(response.status).toBeLessThan(400);
    const token = response.headers
      .get("set-cookie")
      ?.match(/better-auth\.session_token=([^;]+)/)?.[1];
    expect(token).toBeTruthy();
    const cookie = `better-auth.session_token=${token}`;
    const actor = await rpc<{ userId: string; spaceId: string }>(cookie, "me");
    users.push(actor.userId);
    const row = await asSystem(
      handles.prisma,
      "marketplace account fixture",
    ).space.findUniqueOrThrow({ where: { id: actor.spaceId } });
    organizations.push(row.organizationId);
    return cookie;
  }
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: url,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      pluginRepoFetcher: async (source, signal) => {
        const repo = await fixture.repo(source, signal);
        return privateEndpoint
          ? {
              ...repo,
              files: repo.files.map((file) => ({
                ...file,
                content: file.content.replaceAll("marketplace-tools.example.test", "127.0.0.1"),
              })),
            }
          : repo;
      },
      pluginMarketplaceRead: fixture.index,
      remoteConnectors: {
        fetch: fixture.fetch,
        resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
      },
    });
    expect(await describeRowSecurity(handles.prisma)).toMatchObject({ enforced: true });
    owner = await signup("owner");
    stranger = await signup("stranger");
  });
  afterAll(async () => {
    try {
      if (handles) {
        const p = asSystem(handles.prisma, "marketplace API fixture cleanup");
        await p.organization.deleteMany({ where: { id: { in: organizations } } });
        await p.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      await handles?.stop();
      vi.unstubAllEnvs();
      rmSync(dataDir, { recursive: true, force: true });
    }
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  it("requires authentication for catalog and preview", async () => {
    expect((await request("", "marketplace/catalog")).status).toBe(401);
    expect(
      (await request("", "capabilities/pluginPreview", { source: MARKETPLACE_FIXTURE_SOURCE }))
        .status,
    ).toBe(401);
  });
  it("browses, previews and confirms the immutable repository without contacting its MCP server", async () => {
    const catalog = await rpc<PluginMarketplaceCatalog>(owner, "marketplace/catalog");
    expect(catalog.entries.map((item) => item.name)).toEqual(
      expect.arrayContaining(["planning-notes", "review-kit"]),
    );
    const preview = await rpc<PluginPreview>(owner, "capabilities/pluginPreview", {
      source: MARKETPLACE_FIXTURE_SOURCE,
    });
    expect(preview.pinnedSource).toBe(`${MARKETPLACE_FIXTURE_SOURCE}@${"e".repeat(40)}`);
    expect(preview.skipped).toContainEqual(
      expect.objectContaining({ kind: "editor_only", name: "hooks/" }),
    );
    const input = {
      kind: "plugin",
      name: preview.name,
      source: preview.pinnedSource,
      pluginDigest: preview.digest,
    };
    const install = await rpc<CapabilityInstall>(owner, "capabilities/install", input);
    expect(install).toMatchObject({
      kind: "plugin",
      source: MARKETPLACE_FIXTURE_SOURCE,
      config: { parts: ["connector", "skills"] },
    });
    const servers = await rpc<{ installId: string | null }[]>(owner, "mcp/servers/list");
    expect(servers.some((server) => server.installId === install.id)).toBe(true);
    expect((await request(owner, "capabilities/install", input)).status).toBe(409);
    expect(fixture.calls).toEqual([]);
    await rpc(owner, "capabilities/remove", { id: install.id });
  });
  it("preserves owner isolation and removes the final part through one API transaction", async () => {
    const preview = await rpc<PluginPreview>(owner, "capabilities/pluginPreview", {
      source: MARKETPLACE_FIXTURE_SOURCE,
    });
    const install = await rpc<CapabilityInstall>(owner, "capabilities/install", {
      kind: "plugin",
      name: preview.name,
      source: preview.pinnedSource,
      pluginDigest: preview.digest,
      pluginParts: ["skills"],
    });
    expect(await rpc<CapabilityInstall[]>(stranger, "capabilities/list")).toEqual([]);
    expect(
      (await request(stranger, "capabilities/pluginParts", { id: install.id, parts: [] })).status,
    ).toBe(404);
    await rpc(stranger, "capabilities/remove", { id: install.id });
    expect(await rpc<CapabilityInstall[]>(owner, "capabilities/list")).toHaveLength(1);
    expect(await rpc(owner, "capabilities/pluginParts", { id: install.id, parts: [] })).toEqual({
      install: null,
    });
    expect(await rpc<CapabilityInstall[]>(owner, "capabilities/list")).toEqual([]);
    expect(await rpc(owner, "agentSkills/list")).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ source: "plugin" })]),
    );
  });
  it("rejects mutable source and repeated parts at the contract boundary", async () => {
    const preview = await rpc<PluginPreview>(owner, "capabilities/pluginPreview", {
      source: MARKETPLACE_FIXTURE_SOURCE,
    });
    const base = {
      kind: "plugin",
      name: preview.name,
      source: MARKETPLACE_FIXTURE_SOURCE,
      pluginDigest: preview.digest,
    };
    expect((await request(owner, "capabilities/install", base)).status).toBe(400);
    expect(
      (await request(owner, "capabilities/install", { ...base, source: "invalid source" })).status,
    ).toBe(400);
    expect(
      (
        await request(owner, "capabilities/install", {
          ...base,
          source: preview.pinnedSource,
          pluginParts: ["skills", "skills"],
        })
      ).status,
    ).toBe(400);
    expect(fixture.calls).toEqual([]);
  });
  it("closes pending MCP cards, assignments and OAuth sessions when removing connectors", async () => {
    const preview = await rpc<PluginPreview>(owner, "capabilities/pluginPreview", {
      source: MARKETPLACE_FIXTURE_SOURCE,
    });
    const install = await rpc<CapabilityInstall>(owner, "capabilities/install", {
      kind: "plugin",
      name: preview.name,
      source: preview.pinnedSource,
      pluginDigest: preview.digest,
    });
    const me = await rpc<{ spaceId: string; userId: string }>(owner, "me");
    const actor = { spaceId: me.spaceId, userId: me.userId };
    const p = asSystem(handles.prisma, "MCP lifecycle fixture");
    const server = await p.mcpServer.findFirstOrThrow({ where: { installId: install.id } });
    const bot = await p.bot.create({
      data: { ...actor, name: "Plugin cleanup", color: "test-color" },
    });
    const thread = await p.thread.create({ data: { ...actor, botId: bot.id, nextMessageSeq: 1 } });
    const card = await p.message.create({
      data: {
        threadId: thread.id,
        botId: bot.id,
        seq: 0,
        role: "bot",
        searchTokens: [],
        blocks: [
          { kind: "mcp_approval", name: server.name, serverId: server.id, status: "pending" },
        ],
      },
    });
    await p.botMcpServer.create({ data: { ...actor, botId: bot.id, serverId: server.id } });
    await p.mcpOAuthSession.create({
      data: {
        ...actor,
        id: `fixture-${server.id}`,
        serverId: server.id,
        endpoint: server.endpoint!,
        redirectUri: "taskilo://oauth",
        oauthCiphertext: "synthetic-session",
      },
    });
    await rpc(owner, "capabilities/pluginParts", { id: install.id, parts: ["skills"] });
    expect(await p.botMcpServer.count({ where: { serverId: server.id } })).toBe(0);
    expect(await p.mcpOAuthSession.count({ where: { serverId: server.id } })).toBe(0);
    expect((await p.message.findUniqueOrThrow({ where: { id: card.id } })).blocks).toEqual([
      expect.objectContaining({ status: "dismissed" }),
    ]);
    expect(await p.agentSkill.count({ where: { installId: install.id } })).toBe(1);
    await rpc(owner, "capabilities/remove", { id: install.id });
  });
  it("rejects private plugin destinations before any connection even for a deployment owner", async () => {
    const p = asSystem(handles.prisma, "deployment owner endpoint fixture");
    const original = await p.deploymentSettings.findUnique({ where: { id: "default" } });
    const me = await rpc<{ userId: string }>(owner, "me");
    await p.deploymentSettings.upsert({
      where: { id: "default" },
      create: { id: "default", ownerUserId: me.userId },
      update: { ownerUserId: me.userId },
    });
    privateEndpoint = true;
    try {
      expect((await rpc<{ isDeploymentOwner: boolean }>(owner, "me")).isDeploymentOwner).toBe(true);
      const preview = await rpc<PluginPreview>(owner, "capabilities/pluginPreview", {
        source: MARKETPLACE_FIXTURE_SOURCE,
      });
      const response = await request(owner, "capabilities/install", {
        kind: "plugin",
        name: preview.name,
        source: preview.pinnedSource,
        pluginDigest: preview.digest,
        pluginParts: ["connector"],
      });
      expect(response.status).toBe(400);
      expect(await rpc<CapabilityInstall[]>(owner, "capabilities/list")).toEqual([]);
      expect(fixture.calls).toEqual([]);
    } finally {
      privateEndpoint = false;
      if (original)
        await p.deploymentSettings.update({
          where: { id: "default" },
          data: { ownerUserId: original.ownerUserId },
        });
      else await p.deploymentSettings.delete({ where: { id: "default" } });
    }
  });
});
