import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginRepoFetcher } from "@rakazo/adapters";
import { EmailEmulator } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import {
  approvedIntegrationClaims,
  approvedPluginEntries,
  listPluginSubmissions,
  pluginSubmissionRoutes,
  reviewPluginSubmission,
} from "@rakazo/api/plugin-submissions";
import type { PluginMarketplaceCatalog } from "@rakazo/contracts";
import {
  INTEGRATION_CLAIM_CONFIRM_PATH,
  INTEGRATION_CLAIMS_PATH,
  PLUGIN_SUBMISSIONS_PATH,
} from "@rakazo/contracts";
import {
  asSystem,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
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
postgres("marketplace submissions under restricted PostgreSQL and the actual API", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  let owner: string,
    stranger: string,
    ownerId: string,
    strangerId: string,
    ownerSpace: string,
    previousOwner: string | null;
  const users: string[] = [],
    organizations: string[] = [],
    ids: string[] = [];
  const stamp = randomUUID(),
    dataDir = mkdtempSync(join(tmpdir(), "taskilo-submissions-"));
  const email = new EmailEmulator();
  const fixture = new PluginMarketplaceFixture(async () => {
    throw new Error("Live networking disabled in submission acceptance");
  });
  const supportedRepo: PluginRepoFetcher = async (ref, signal) => {
    const repo = await fixture.repo(ref, signal);
    return { ...repo, files: repo.files.filter((file) => !file.path.startsWith("hooks/")) };
  };
  const remoteConnectors = {
    resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
  };
  const p = () => asSystem(handles.prisma, "submission fixture");
  const deps = () => ({
    prisma: handles.prisma,
    email,
    pluginRepoFetcher: supportedRepo,
    remoteConnectors,
  });
  const system = <T>(fn: () => Promise<T>) => runAsSystem("submission review fixture", fn);
  const publicRoutes = (delivery = email, onEmailError?: (error: unknown) => void) =>
    pluginSubmissionRoutes({
      prisma: handles.prisma,
      adminEmails: ["admin@example.test"],
      email: delivery,
      onEmailError,
      webOrigin: "http://127.0.0.1:5173",
      clientIp: (c) => c.req.header("x-test-ip"),
    });
  const input = (extra: object = {}) => ({
    email: `author-${randomUUID()}@example.test`,
    name: "Submission fixture",
    website: "https://example.test",
    logo: "https://example.test/icon.png",
    source: MARKETPLACE_FIXTURE_SOURCE,
    description: "Public description",
    testing: "Private synthetic testing notes",
    tested: true,
    ...extra,
  });
  async function submit(body: unknown, routes = publicRoutes()) {
    const response = await routes.request(PLUGIN_SUBMISSIONS_PATH, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "accept-language": "de",
        "x-test-ip": "192.0.2.1",
      },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      const payload = (await response.clone().json()) as { id: string };
      if (!ids.includes(payload.id)) ids.push(payload.id);
    }
    return response;
  }
  async function seed(extra: object = {}) {
    const { tested: _tested, ...data } = input(extra);
    const row = await p().pluginSubmission.create({ data: { ...data, updatedAt: new Date(0) } });
    ids.push(row.id);
    return row;
  }
  async function request(cookie: string, method: string, body: unknown = {}) {
    return handles.app.request(`/rpc/${method}`, {
      method: "POST",
      headers: { cookie, origin: "http://127.0.0.1:5173", "content-type": "application/json" },
      body: JSON.stringify({ json: body }),
    });
  }
  async function signup(label: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { origin: "http://127.0.0.1:5173", "content-type": "application/json" },
      body: JSON.stringify({
        email: `${label}-${stamp}@example.test`,
        name: label,
        password: "password12",
      }),
    });
    expect(response.status).toBeLessThan(400);
    const cookie = `better-auth.session_token=${response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1]}`;
    const me = (await (await request(cookie, "me")).json()) as {
      json: { userId: string; spaceId: string };
    };
    users.push(me.json.userId);
    const space = await p().space.findUniqueOrThrow({ where: { id: me.json.spaceId } });
    organizations.push(space.organizationId);
    return { cookie, ...me.json };
  }
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: url,
      dataDir,
      email,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      pluginRepoFetcher: supportedRepo,
      pluginMarketplaceRead: fixture.index,
      remoteConnectors,
    });
    expect(await describeRowSecurity(handles.prisma)).toMatchObject({ enforced: true });
    const a = await signup("submission-owner"),
      b = await signup("submission-stranger");
    owner = a.cookie;
    ownerId = a.userId;
    ownerSpace = a.spaceId;
    stranger = b.cookie;
    strangerId = b.userId;
    previousOwner = (await p().deploymentSettings.findUniqueOrThrow({ where: { id: "default" } }))
      .ownerUserId;
    await p().deploymentSettings.update({
      where: { id: "default" },
      data: { ownerUserId: ownerId },
    });
    await p().user.update({ where: { id: ownerId }, data: { emailVerified: true } });
  });
  afterAll(async () => {
    try {
      if (handles) {
        await p().pluginSubmission.deleteMany({ where: { id: { in: ids } } });
        await p().deploymentSettings.update({
          where: { id: "default" },
          data: {
            ownerUserId: previousOwner && !users.includes(previousOwner) ? previousOwner : null,
          },
        });
        await p().organization.deleteMany({ where: { id: { in: organizations } } });
        await p().user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      await handles?.stop();
      vi.unstubAllEnvs();
      rmSync(dataDir, { recursive: true, force: true });
    }
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  it("requires the deployment owner for review and keeps review rows out of tenants", async () => {
    expect((await request("", "marketplace/submissions")).status).toBe(401);
    expect((await request(stranger, "marketplace/submissions")).status).toBe(403);
    const row = await seed();
    expect(
      (
        await request(stranger, "marketplace/review", {
          id: row.id,
          revision: 0,
          decision: "reject",
          reason: "Fixture",
        })
      ).status,
    ).toBe(403);
    expect(
      await runAsTenant({ userId: ownerId, spaceId: ownerSpace }, () =>
        handles.prisma.pluginSubmission.findMany(),
      ),
    ).toEqual([]);
    const response = await request(owner, "marketplace/submissions");
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { json: { id: string }[] }).json.some(
        (item) => item.id === row.id,
      ),
    ).toBe(true);
  });
  it("permits anonymous marketing CORS only on the public form endpoints", async () => {
    for (const path of [
      PLUGIN_SUBMISSIONS_PATH,
      INTEGRATION_CLAIMS_PATH,
      INTEGRATION_CLAIM_CONFIRM_PATH,
    ]) {
      const response = await handles.app.request(path, {
        method: "OPTIONS",
        headers: {
          origin: "https://marketing.example.test",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });
      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    }
    for (const path of ["/rpc/marketplace/submissions", "/api/auth/sign-in/email"]) {
      const response = await handles.app.request(path, {
        method: "OPTIONS",
        headers: {
          origin: "https://marketing.example.test",
          "access-control-request-method": "POST",
        },
      });
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });

  it("mounts bounded public submission routes on the actual API", async () => {
    const response = await handles.app.request(PLUGIN_SUBMISSIONS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input({ source: "https://other.example.test/plugin" })),
    });
    expect(response.status).toBe(400);
    const accepted = await handles.app.request(PLUGIN_SUBMISSIONS_PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input()),
    });
    expect(accepted.status).toBe(201);
    ids.push(((await accepted.json()) as { id: string }).id);
  });
  it("updates only the same author's pending submission and sends generic translated receipts", async () => {
    const routes = publicRoutes(),
      body = input();
    const first = await submit(body, routes),
      row = (await first.json()) as { id: string };
    expect(first.status).toBe(201);
    await vi.waitFor(() =>
      expect(
        email.sent.some((item) => item.to === body.email && item.subject.includes("Taskilo")),
      ).toBe(true),
    );
    const receipt = email.sent.find((item) => item.to === body.email)!;
    expect(receipt.text).not.toContain(body.name);
    expect(receipt.text).not.toContain(body.testing);
    expect(receipt.subject).toBe("Wir haben dein Taskilo-Plugin erhalten");
    const updated = await submit(
      { ...body, email: body.email.toUpperCase(), description: "Updated public text" },
      routes,
    );
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as { id: string }).id).toBe(row.id);
    const other = await submit(input({ description: "Another author" }), routes);
    expect(((await other.json()) as { id: string }).id).not.toBe(row.id);
    expect(
      (await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).description,
    ).toBe("Updated public text");
  });
  it("serializes concurrent resubmissions for the same author and repository", async () => {
    const routes = publicRoutes(),
      body = input();
    const responses = await Promise.all([
      submit(body, routes),
      submit({ ...body, description: "Revised" }, routes),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    const values = await Promise.all(
      responses.map((response) => response.json() as Promise<{ id: string }>),
    );
    expect(values[0]!.id).toBe(values[1]!.id);
    expect(await p().pluginSubmission.count({ where: { email: body.email } })).toBe(1);
    expect(
      (await p().pluginSubmission.findUniqueOrThrow({ where: { id: values[0]!.id } })).revision,
    ).toBe(1);
  });
  it("requires the revision the reviewer actually loaded", async () => {
    const row = await seed();
    await p().pluginSubmission.update({
      where: { id: row.id },
      data: { description: "Changed after review opened", revision: { increment: 1 } },
    });
    const fetcher = vi.fn();
    await expect(
      system(() =>
        reviewPluginSubmission(
          { ...deps(), pluginRepoFetcher: fetcher },
          { id: row.id, revision: 0, decision: "approve" },
          ownerId,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(fetcher).not.toHaveBeenCalled();
    expect((await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      "pending",
    );
  });
  it("rejects unrelated and parent-suffix claim addresses", async () => {
    for (const address of ["claim@other.test", "claim@co.uk"]) {
      expect(
        (
          await submit({
            claim: "notes",
            name: "Notes",
            email: address,
            website: "https://notes.co.uk",
          })
        ).status,
      ).toBe(400);
    }
  });
  async function claim(routes = publicRoutes(), extra: object = {}) {
    const address = `claim-${randomUUID()}@example.test`;
    const body = {
      claim: `notes-${randomUUID()}`,
      name: "Notes",
      email: address,
      website: "https://example.test",
      ...extra,
    };
    const response = await submit(body, routes);
    expect(response.status).toBeLessThan(300);
    const row = (await response.json()) as { id: string; status: string };
    await vi.waitFor(() => expect(email.sent.some((item) => item.to === address)).toBe(true));
    const href = email.sent
      .filter((item) => item.to === address)
      .at(-1)!
      .text.match(/https?:\/\/\S+token=[\w-]+/)![0];
    const token = new URL(href).searchParams.get("token")!;
    return { body, row, token, href };
  }
  it("stores only token hashes, excludes unconfirmed claims and confirms once", async () => {
    const routes = publicRoutes(),
      c = await claim(routes);
    expect(c.row.status).toBe("unconfirmed");
    expect(
      (
        await request(owner, "marketplace/review", {
          id: c.row.id,
          revision: 0,
          decision: "approve",
        })
      ).status,
    ).toBe(409);
    const stored = await p().pluginSubmission.findUniqueOrThrow({ where: { id: c.row.id } });
    expect(stored.confirmToken).toHaveLength(64);
    expect(stored.confirmToken).not.toBe(c.token);
    expect(
      (await system(() => listPluginSubmissions(handles.prisma, "pending"))).some(
        (row) => row.id === c.row.id,
      ),
    ).toBe(false);
    expect(
      (await routes.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=${c.token}`)).status,
    ).toBe(303);
    expect(
      (await routes.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=${c.token}`)).status,
    ).toBe(404);
    expect(await p().pluginSubmission.findUniqueOrThrow({ where: { id: c.row.id } })).toMatchObject(
      { status: "pending", confirmToken: null, confirmExpiresAt: null },
    );
    expect(
      (
        await request(owner, "marketplace/review", {
          id: c.row.id,
          revision: 0,
          decision: "approve",
        })
      ).status,
    ).toBe(200);
    expect(await approvedIntegrationClaims(handles.prisma)).toContainEqual({
      slug: c.body.claim,
      website: c.body.website,
    });
  });
  it("refuses expired tokens and malformed tokens without changing a claim", async () => {
    const routes = publicRoutes(),
      c = await claim(routes);
    await p().pluginSubmission.update({
      where: { id: c.row.id },
      data: { confirmExpiresAt: new Date(0) },
    });
    const response = await routes.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=${c.token}`);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toContain("?expired");
    expect((await routes.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=bad`)).status).toBe(404);
    expect((await p().pluginSubmission.findUniqueOrThrow({ where: { id: c.row.id } })).status).toBe(
      "unconfirmed",
    );
  });
  it("throttles before replacing the last delivered confirmation token", async () => {
    const routes = publicRoutes(),
      c = await claim(routes);
    expect((await submit(c.body, routes)).status).toBe(200);
    expect((await submit(c.body, routes)).status).toBe(200);
    await vi.waitFor(() =>
      expect(email.sent.filter((item) => item.to === c.body.email)).toHaveLength(3),
    );
    const lastToken = email.sent
      .filter((item) => item.to === c.body.email)
      .at(-1)!
      .text.match(/token=([\w-]+)/)![1];
    expect((await submit(c.body, routes)).status).toBe(429);
    expect(
      (await routes.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=${lastToken}`)).status,
    ).toBe(303);
  });
  it("leaves no unconfirmable claim when transactional delivery is absent", async () => {
    const routes = pluginSubmissionRoutes({
      prisma: handles.prisma,
      adminEmails: ["admin@example.test"],
      webOrigin: "http://127.0.0.1:5173",
      clientIp: () => "192.0.2.1",
    });
    const body = {
      claim: `no-mail-${randomUUID()}`,
      name: "Notes",
      email: "owner@example.test",
      website: "https://example.test",
    };
    expect((await submit(body, routes)).status).toBe(503);
    expect(await p().pluginSubmission.count({ where: { claim: body.claim } })).toBe(0);
  });
  it("bounds streamed bodies and per-IP attempts", async () => {
    const routes = publicRoutes();
    expect(
      (await routes.request(PLUGIN_SUBMISSIONS_PATH, { method: "POST", body: "x".repeat(32769) }))
        .status,
    ).toBe(413);
    expect(
      (await routes.request(PLUGIN_SUBMISSIONS_PATH, { method: "POST", body: "{" })).status,
    ).toBe(400);
    for (let i = 0; i < 8; i++)
      expect(
        (await routes.request(PLUGIN_SUBMISSIONS_PATH, { method: "POST", body: "{}" })).status,
      ).toBe(400);
    expect(
      (await routes.request(PLUGIN_SUBMISSIONS_PATH, { method: "POST", body: "{}" })).status,
    ).toBe(429);
    expect(
      (
        await routes.request(PLUGIN_SUBMISSIONS_PATH, {
          method: "POST",
          headers: { "x-test-ip": "192.0.2.9" },
          body: "{}",
        })
      ).status,
    ).toBe(400);
  });
  it("does not lose accepted submissions when mail delivery fails", async () => {
    const failing = new EmailEmulator();
    failing.failNextSends(2);
    const error = vi.fn();
    const response = await submit(input(), publicRoutes(failing, error));
    expect(response.status).toBe(201);
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(
      (
        await p().pluginSubmission.findUniqueOrThrow({
          where: { id: ((await response.json()) as { id: string }).id },
        })
      ).status,
    ).toBe("pending");
  });
  it("approves through owner RPC and lists only immutable public metadata", async () => {
    const row = await seed({ locale: "fr" });
    const response = await request(owner, "marketplace/review", {
      id: row.id,
      revision: 0,
      decision: "approve",
    });
    expect(response.status).toBe(200);
    expect(await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "approved",
      pinnedSource: `${MARKETPLACE_FIXTURE_SOURCE}@${"e".repeat(40)}`,
      hasConnector: true,
      skillCount: 1,
    });
    const catalogResponse = await request(stranger, "marketplace/catalog");
    const catalog = ((await catalogResponse.json()) as { json: PluginMarketplaceCatalog }).json;
    const approved = catalog.entries.find((item) => item.registry === "Taskilo")!;
    expect(approved).toMatchObject({
      source: `${MARKETPLACE_FIXTURE_SOURCE}@${"e".repeat(40)}`,
      installedSource: MARKETPLACE_FIXTURE_SOURCE,
    });
    expect(JSON.stringify(catalog)).not.toContain(row.email);
    expect(JSON.stringify(catalog)).not.toContain(row.testing!);
    expect(JSON.stringify(catalog)).not.toContain("confirmToken");
    await vi.waitFor(() =>
      expect(email.sent.find((message) => message.to === row.email)?.html).toContain('lang="fr"'),
    );
    const searched = await request(stranger, "marketplace/catalog", { query: row.name });
    expect(
      ((await searched.json()) as { json: PluginMarketplaceCatalog }).json.entries.some(
        (entry) => entry.registry === "Taskilo",
      ),
    ).toBe(true);
    expect(fixture.calls).toEqual([]);
  });
  it("rejects without fetching a repository and keeps rejected contacts private", async () => {
    const row = await seed();
    const fetcher = vi.fn();
    await system(() =>
      reviewPluginSubmission(
        { ...deps(), pluginRepoFetcher: fetcher },
        { id: row.id, revision: 0, decision: "reject", reason: "Needs documentation" },
        ownerId,
      ),
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect((await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).reason).toBe(
      "Needs documentation",
    );
  });
  it("refuses partial plugins, empty plugins and private MCP endpoints even for the owner", async () => {
    for (const fetcher of [
      fixture.repo,
      async () => ({
        resolvedSha: "e".repeat(40),
        files: [{ path: ".cursor-plugin/plugin.json", content: '{"name":"empty"}' }],
      }),
      async (ref: Parameters<PluginRepoFetcher>[0]) => {
        const repo = await supportedRepo(ref);
        return {
          ...repo,
          files: repo.files.map((file) => ({
            ...file,
            content: file.content.replaceAll("marketplace-tools.example.test", "127.0.0.1"),
          })),
        };
      },
    ] satisfies PluginRepoFetcher[]) {
      const row = await seed();
      await expect(
        system(() =>
          reviewPluginSubmission(
            { ...deps(), pluginRepoFetcher: fetcher },
            { id: row.id, revision: 0, decision: "approve" },
            ownerId,
          ),
        ),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect((await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
        "pending",
      );
    }
  });
  it("commits exactly one concurrent decision", async () => {
    const row = await seed();
    const results = await Promise.allSettled(
      ["first", "second"].map((reason) =>
        system(() =>
          reviewPluginSubmission(
            deps(),
            { id: row.id, revision: 0, decision: "reject", reason },
            ownerId,
          ),
        ),
      ),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
  });
  it("preserves an author's resubmission made during preview", async () => {
    const row = await seed();
    const fetcher: PluginRepoFetcher = async (ref) => {
      expect(
        (await submit(input({ email: row.email, description: "Author revised this" }))).status,
      ).toBe(200);
      return supportedRepo(ref);
    };
    await expect(
      system(() =>
        reviewPluginSubmission(
          { ...deps(), pluginRepoFetcher: fetcher },
          { id: row.id, revision: 0, decision: "approve" },
          ownerId,
        ),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "pending",
      description: "Author revised this",
    });
  });
  it("rechecks owner authority after preview and refuses aborted decisions", async () => {
    const row = await seed(),
      controller = new AbortController();
    const changedOwner: PluginRepoFetcher = async (ref) => {
      await p().deploymentSettings.update({
        where: { id: "default" },
        data: { ownerUserId: strangerId },
      });
      return supportedRepo(ref);
    };
    try {
      await expect(
        system(() =>
          reviewPluginSubmission(
            { ...deps(), pluginRepoFetcher: changedOwner },
            { id: row.id, revision: 0, decision: "approve" },
            ownerId,
          ),
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      await p().deploymentSettings.update({
        where: { id: "default" },
        data: { ownerUserId: ownerId },
      });
    }
    const aborted: PluginRepoFetcher = async (ref) => {
      controller.abort();
      return supportedRepo(ref);
    };
    await expect(
      system(() =>
        reviewPluginSubmission(
          { ...deps(), pluginRepoFetcher: aborted },
          { id: row.id, revision: 0, decision: "approve" },
          ownerId,
          controller.signal,
        ),
      ),
    ).rejects.toBeTruthy();
    expect((await p().pluginSubmission.findUniqueOrThrow({ where: { id: row.id } })).status).toBe(
      "pending",
    );
  });
  it("publishes newest approved claims and plugins without contact or confirmation fields", async () => {
    const claimSlug = `approved-${randomUUID()}`;
    await seed({
      claim: claimSlug,
      source: null,
      testing: null,
      description: "",
      status: "approved",
      website: "https://older.example.test",
      reviewedAt: new Date(1),
    });
    await seed({
      claim: claimSlug,
      source: null,
      testing: null,
      description: "",
      status: "approved",
      website: "https://newer.example.test",
      reviewedAt: new Date(2),
    });
    const claims = await approvedIntegrationClaims(handles.prisma);
    expect(claims.filter((item) => item.slug === claimSlug)).toEqual([
      { slug: claimSlug, website: "https://newer.example.test" },
    ]);
    expect(
      (await approvedPluginEntries(handles.prisma)).filter(
        (item) => item.installedSource === MARKETPLACE_FIXTURE_SOURCE,
      ),
    ).toHaveLength(1);
    const response = await handles.app.request(INTEGRATION_CLAIMS_PATH);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("max-age=300");
    expect(JSON.stringify(await response.json())).not.toContain("email");
  });
});
