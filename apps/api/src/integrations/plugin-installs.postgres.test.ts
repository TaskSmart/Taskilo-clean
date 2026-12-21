import { randomBytes, randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { PluginRepoFile } from "@rakazo/adapters";
import {
  EncryptedSecretStore,
  previewPluginInstall,
  skillReadFromTool,
  withSecretPersistence,
} from "@rakazo/adapters";
import type { Actor, PluginPart } from "@rakazo/contracts";
import { buildSkillMd } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import {
  accountCapabilitiesChangesScope,
  createDb,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  LocalKeyProvider,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { createAgentSkillsService } from "../bots/agent-skills.js";

import type { RouterDeps } from "../router.js";

import { createRouter } from "../router.js";
import { installPlugin, removePlugin, setPluginParts } from "./plugin-installs.js";

const url = process.env.TASKILO_MARKETPLACE_TEST_DATABASE_URL;

if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_marketplace_"))
)
  throw new Error("Requires a disposable local taskilo_marketplace_ database");

const SHA = "e".repeat(40),
  SOURCE = "https://github.com/example/plugin",
  PIN = `${SOURCE}@${SHA}`;

const HEADER = "synthetic-private-plugin-header";

const SKILL =
  "---\nname: plugin-reference\ndescription: Read a reference\n---\n\nRead references/guide.md.\n";

const repoFiles = (): PluginRepoFile[] => [
  {
    path: "plugin.json",
    content: JSON.stringify({
      $schema: "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json",
      name: "fixture-plugin",
    }),
  },
  { path: "skills/reference/SKILL.md", content: SKILL },
  { path: "skills/reference/references/guide.md", content: "Synthetic companion reference." },
  {
    path: "mcp.json",
    content: JSON.stringify({
      $schema: "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json",
      mcpServers: {
        notes: {
          type: "streamable-http",
          url: "https://tools.example.test/mcp",
          headers: { "X-Tenant": HEADER },
        },
      },
    }),
  },
];

const postgres = url ? describe : describe.skip;

postgres("plugin installation under restricted PostgreSQL", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: ReturnType<typeof createDb>["prisma"];
  const secrets = new EncryptedSecretStore("synthetic-plugin-test-key");
  const users: string[] = [];
  beforeAll(async () => {
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "plugins", key: randomBytes(32) }]),
      encryptContent: true,
    });
    prisma = withSecretPersistence(db.prisma, secrets);
    expect(await describeRowSecurity(prisma)).toMatchObject({ enforced: true });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    if (!db) return;
    await runAsSystem("plugin fixtures cleanup", async () => {
      await prisma.organization.deleteMany({ where: { id: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    });
    await db.prisma.$disconnect();
    await db.pool.end();
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  async function fixture() {
    const id = randomUUID();
    users.push(id);
    await runAsSystem("plugin fixture", async () => {
      await prisma.user.create({ data: { id, name: "Plugin test", email: `${id}@example.test` } });
      await prisma.organization.create({
        data: { id, name: "Plugin test", slug: id, createdAt: new Date() },
      });
      await prisma.space.create({
        data: { id, organizationId: id, name: "Plugin test", isDefault: true },
      });
      await prisma.member.create({
        data: { id, userId: id, organizationId: id, role: "owner", createdAt: new Date() },
      });
    });
    const actor: Actor = {
      spaceId: id,
      userId: id,
      email: `${id}@example.test`,
      isDeploymentOwner: false,
    };
    let files = repoFiles();
    const deps: Parameters<typeof setPluginParts>[0] = {
      prisma,
      secrets,
      fetcher: vi.fn(async () => ({ files, resolvedSha: SHA })),
      assertEndpoint: vi.fn(async () => {}),
      removeServer: async (tx, server) => {
        await tx.mcpServer.deleteMany({
          where: { id: server.id, spaceId: actor.spaceId, userId: actor.userId },
        });
        if (server.secretId)
          await tx.secret.deleteMany({
            where: {
              id: server.secretId,
              spaceId: actor.spaceId,
              userId: actor.userId,
              mcpServers: { none: {} },
            },
          });
      },
    };
    const preview = await previewPluginInstall({ source: SOURCE, fetcher: deps.fetcher });
    const input = {
      name: "ignored caller name",
      source: PIN,
      config: {},
      pluginDigest: preview.digest,
    };
    const tenant = <T>(fn: () => Promise<T>) => runAsTenant(actor, fn);
    const install = (parts?: PluginPart[]) =>
      tenant(() => installPlugin(deps, actor, { ...input, pluginParts: parts }));
    return {
      actor,
      deps,
      input,
      tenant,
      install,
      changeFiles: (value: PluginRepoFile[]) => {
        files = value;
      },
    };
  }
  it("persists encrypted headers and reads installed references through the actual tool", async () => {
    const f = await fixture();
    const install = await f.install();
    await f.tenant(async () => {
      expect(install).toMatchObject({
        kind: "plugin",
        name: "fixture-plugin",
        source: SOURCE,
        version: SHA,
        config: { parts: ["connector", "skills"] },
      });
      expect(JSON.stringify(install)).not.toContain(HEADER);
      const skill = await prisma.agentSkill.findFirstOrThrow({ where: { installId: install.id } });
      const server = await prisma.mcpServer.findFirstOrThrow({ where: { installId: install.id } });
      expect(skill.source).toBe("plugin");
      expect(server.headers).toEqual({ "X-Tenant": true });
      expect(await prisma.botMcpServer.count({ where: { serverId: server.id } })).toBe(0);
      const secret = await prisma.secret.findUniqueOrThrow({ where: { id: server.secretId! } });
      expect(secret.ciphertext).not.toContain(HEADER);
      expect(await secrets.load(secret.ciphertext, secret.id)).toContain(HEADER);
      expect(
        await skillReadFromTool(prisma, f.actor, { name: skill.name, file: "references/guide.md" }),
      ).toMatchObject({ content: "Synthetic companion reference." });
      await expect(
        createAgentSkillsService(prisma).update(f.actor, { skillId: skill.id, body: "changed" }),
      ).rejects.toThrow(/read-only/);
    });
  });
  it.each(["digest", "pin", "config", "credential", "parts"])(
    "refuses unconfirmed %s before writing secrets",
    async (kind) => {
      const f = await fixture();
      const put = vi.spyOn(secrets, "put");
      const input = {
        ...f.input,
        ...(kind === "digest"
          ? { pluginDigest: `sha256:${"0".repeat(64)}` }
          : kind === "pin"
            ? { source: SOURCE }
            : kind === "config"
              ? { config: { unexpected: true } }
              : kind === "credential"
                ? { credential: "synthetic" }
                : { pluginParts: ["skills", "skills"] as PluginPart[] }),
      };
      await expect(f.tenant(() => installPlugin(f.deps, f.actor, input))).rejects.toThrow();
      expect(put).not.toHaveBeenCalled();
      expect(
        await f.tenant(() => prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })),
      ).toBe(0);
    },
  );
  it("serializes competing installations and cleans the losing prepared secret", async () => {
    const f = await fixture();
    const deleted = vi.spyOn(secrets, "delete");
    const results = await Promise.allSettled([f.install(), f.install()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(deleted).toHaveBeenCalledTimes(1);
    await f.tenant(async () => {
      expect(await prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })).toBe(1);
      expect(await prisma.secret.count({ where: { userId: f.actor.userId } })).toBe(1);
    });
  });
  it("rolls back a user-skill collision and cleans encrypted provider material", async () => {
    const f = await fixture();
    await f.tenant(() => createAgentSkillsService(prisma).create(f.actor, { content: SKILL }));
    const deleted = vi.spyOn(secrets, "delete");
    await expect(f.install()).rejects.toThrow(/name|installed/);
    expect(deleted).toHaveBeenCalledTimes(1);
    await f.tenant(async () => {
      expect(await prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })).toBe(0);
      expect(await prisma.mcpServer.count({ where: { userId: f.actor.userId } })).toBe(0);
      expect(await prisma.secret.count({ where: { userId: f.actor.userId } })).toBe(0);
    });
  });
  it("installs and removes parts independently at the saved commit", async () => {
    const f = await fixture();
    const installed = await f.install(["skills"]);
    const parts = (value: PluginPart[]) =>
      f.tenant(() => setPluginParts(f.deps, f.actor, { id: installed.id, parts: value }));
    await parts(["skills", "connector"]);
    expect(f.deps.fetcher).toHaveBeenLastCalledWith(
      expect.objectContaining({ ref: SHA }),
      undefined,
    );
    await parts(["connector"]);
    await f.tenant(async () => {
      expect(await prisma.agentSkill.count({ where: { installId: installed.id } })).toBe(0);
      expect(await prisma.mcpServer.count({ where: { installId: installed.id } })).toBe(1);
    });
    await parts(["connector", "skills"]);
    await parts(["skills"]);
    await f.tenant(async () => {
      expect(await prisma.agentSkill.count({ where: { installId: installed.id } })).toBe(1);
      expect(await prisma.secret.count({ where: { userId: f.actor.userId } })).toBe(0);
    });
    expect(await parts([])).toBeNull();
    expect(
      await f.tenant(() => prisma.capabilityInstall.findUnique({ where: { id: installed.id } })),
    ).toBeNull();
  });
  it("refuses changed pinned content without changing existing parts", async () => {
    const f = await fixture();
    const installed = await f.install(["skills"]);
    f.changeFiles(repoFiles().map((file) => ({ ...file, content: `${file.content}\n` })));
    await expect(
      f.tenant(() =>
        setPluginParts(f.deps, f.actor, { id: installed.id, parts: ["skills", "connector"] }),
      ),
    ).rejects.toThrow(/changed/);
    expect(
      (
        await f.tenant(() =>
          prisma.capabilityInstall.findUniqueOrThrow({ where: { id: installed.id } }),
        )
      ).config,
    ).toMatchObject({ parts: ["skills"] });
  });
  it("does not remove another owner's plugin or expose its references", async () => {
    const f = await fixture(),
      other = await fixture();
    const installed = await f.install();
    await other.tenant(() => removePlugin(other.deps, other.actor, installed.id));
    await expect(
      other.tenant(() => setPluginParts(other.deps, other.actor, { id: installed.id, parts: [] })),
    ).rejects.toThrow(/not installed/);
    expect(
      await other.tenant(() =>
        skillReadFromTool(prisma, other.actor, {
          name: "plugin-reference",
          file: "references/guide.md",
        }),
      ),
    ).toHaveProperty("error");
    expect(
      await f.tenant(() => prisma.capabilityInstall.findUnique({ where: { id: installed.id } })),
    ).not.toBeNull();
  });
  it.each(["space-member", "organization-member", "space-claim", "organization-claim"])(
    "fences %s revoked during provider preparation",
    async (kind) => {
      const f = await fixture();
      const deleted = vi.spyOn(secrets, "delete");
      f.deps.assertEndpoint = async () =>
        runAsSystem("revocation fixture", async () => {
          if (kind === "space-member")
            await prisma.spaceMember.deleteMany({
              where: { spaceId: f.actor.spaceId, userId: f.actor.userId },
            });
          else if (kind === "organization-member")
            await prisma.member.deleteMany({
              where: { organizationId: f.actor.spaceId, userId: f.actor.userId },
            });
          else
            await prisma.space.update({
              where: { id: f.actor.spaceId },
              data: {
                deletingAt: new Date(0),
                deletionClaimId:
                  kind === "organization-claim"
                    ? "organization-deletion:expired-test"
                    : "expired-space-claim",
              },
            });
        });
      await expect(f.install()).rejects.toThrow();
      expect(deleted).toHaveBeenCalledTimes(1);
      await runAsSystem("revocation verification", async () => {
        expect(await prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })).toBe(0);
        expect(await prisma.secret.count({ where: { userId: f.actor.userId } })).toBe(0);
      });
    },
  );
  it("allows the same source in another owned Space without sharing credentials", async () => {
    const f = await fixture();
    const first = await f.install();
    const spaceId = randomUUID();
    await runAsSystem("second Space fixture", async () => {
      await prisma.space.create({
        data: { id: spaceId, organizationId: f.actor.spaceId, name: "Second" },
      });
      await prisma.spaceMember.create({
        data: {
          id: randomUUID(),
          createdAt: new Date(),
          spaceId,
          userId: f.actor.userId,
          organizationId: f.actor.spaceId,
          role: "owner",
        },
      });
    });
    const actor = { ...f.actor, spaceId };
    const second = await runAsTenant(actor, () => installPlugin(f.deps, actor, f.input));
    expect(second.id).not.toBe(first.id);
    const [left, right] = await runAsSystem("scope verification", () =>
      prisma.mcpServer.findMany({ where: { userId: f.actor.userId }, orderBy: { spaceId: "asc" } }),
    );
    expect(left!.secretId).not.toBe(right!.secretId);
    await expect(
      runAsTenant(actor, () =>
        prisma.agentSkill.updateMany({
          where: { installId: second.id },
          data: { installId: first.id },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      runAsTenant(actor, () =>
        prisma.mcpServer.updateMany({
          where: { installId: second.id },
          data: { installId: first.id },
        }),
      ),
    ).rejects.toThrow();
    await runAsTenant(actor, () => removePlugin(f.deps, actor, second.id));
    expect(
      await f.tenant(() => prisma.capabilityInstall.findUnique({ where: { id: first.id } })),
    ).not.toBeNull();
  });
  it("serializes competing additions and rejects a stale part plan", async () => {
    const f = await fixture();
    const installed = await f.install(["skills"]);
    let released!: () => void;
    const gateDeferred = deferred<void>();
    released = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    let arrived = 0;
    f.deps.assertEndpoint = async () => {
      if (++arrived === 2) released();
      await gate;
    };
    const add = () =>
      f.tenant(() =>
        setPluginParts(f.deps, f.actor, { id: installed.id, parts: ["skills", "connector"] }),
      );
    const deleted = vi.spyOn(secrets, "delete");
    const results = await Promise.allSettled([add(), add()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(deleted).toHaveBeenCalledTimes(1);
    expect(
      await f.tenant(() => prisma.mcpServer.count({ where: { installId: installed.id } })),
    ).toBe(1);
  });
  it("enforces owner association even when two members share the same Space", async () => {
    const f = await fixture(),
      other = await fixture();
    const first = await f.install();
    await runAsSystem("shared organization member fixture", () =>
      prisma.member.create({
        data: {
          id: randomUUID(),
          organizationId: f.actor.spaceId,
          userId: other.actor.userId,
          role: "member",
          createdAt: new Date(),
        },
      }),
    );
    const actor = { ...other.actor, spaceId: f.actor.spaceId };
    const second = await runAsTenant(actor, () => installPlugin(other.deps, actor, other.input));
    await expect(
      runAsTenant(actor, () =>
        prisma.agentSkill.updateMany({
          where: { installId: second.id },
          data: { installId: first.id },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      runAsTenant(actor, () =>
        prisma.mcpServer.updateMany({
          where: { installId: second.id },
          data: { installId: first.id },
        }),
      ),
    ).rejects.toThrow();
    expect(
      await f.tenant(() => prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })),
    ).toBe(1);
  });
  it("cleans a prepared addition when removal wins during endpoint validation", async () => {
    const f = await fixture();
    const installed = await f.install(["skills"]);
    let entered!: () => void, release!: () => void;
    const waitingDeferred = deferred<void>();
    entered = waitingDeferred.resolve;
    const waiting = waitingDeferred.promise;
    const gateDeferred = deferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    f.deps.assertEndpoint = async () => {
      entered();
      await gate;
    };
    const deleted = vi.spyOn(secrets, "delete");
    const pending = f.tenant(() =>
      setPluginParts(f.deps, f.actor, { id: installed.id, parts: ["connector", "skills"] }),
    );
    const result = pending.catch((error: unknown) => error);
    await waiting;
    try {
      await f.tenant(() => removePlugin(f.deps, f.actor, installed.id));
    } finally {
      release();
    }
    expect(await result).toBeInstanceOf(Error);
    expect(deleted).toHaveBeenCalledTimes(1);
    await f.tenant(async () => {
      expect(await prisma.capabilityInstall.count({ where: { userId: f.actor.userId } })).toBe(0);
      expect(await prisma.secret.count({ where: { userId: f.actor.userId } })).toBe(0);
    });
  });
});

const actorScope = ({ userId, spaceId }: Actor) => ({ userId, spaceId });

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

const sha = "a".repeat(40);

const fetcher = async () => ({
  resolvedSha: sha,
  files: [
    { path: ".grok-plugin/plugin.json", content: JSON.stringify({ name: "example-plugin" }) },
    {
      path: "skills/example/SKILL.md",
      content: "---\nname: plugin-test-skill\ndescription: Example\n---\n\nFollow these steps.\n",
    },
    {
      path: ".mcp.json",
      content: JSON.stringify({
        mcpServers: {
          example: {
            type: "http",
            url: "https://tools.example.test/mcp",
            headers: { "X-Tenant": "fake-package-tenant" },
          },
        },
      }),
    },
  ],
});

describe.skipIf(!enabled)("plugin install lifecycle (PostgreSQL, offline providers)", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let actor: Actor;
  const suffix = randomUUID();
  const organizationId = `plugin-org-${suffix}`;
  const teammateId = `plugin-teammate-${suffix}`;
  const teammateSpaceId = `plugin-teammate-space-${suffix}`;
  const teammate: Actor = {
    userId: teammateId,
    spaceId: teammateSpaceId,
    email: `${teammateId}@example.test`,
    isDeploymentOwner: false,
  };
  const secrets = new EncryptedSecretStore("fake-plugin-test-encryption-key");
  const endpoint = vi.fn().mockResolvedValue(undefined);
  const deps = () => ({ prisma, secrets, fetcher, assertEndpoint: endpoint });
  const publishSpaceChange = vi.fn(async () => undefined);
  const client = (asActor = actor) =>
    createRouterClient(
      createRouter({
        prisma,
        secrets,
        pluginRepoFetcher: fetcher,
        remoteConnectors: {
          resolveHostname: async () => [{ address: "203.0.113.10", family: 4 }],
        },
        events: { notify: vi.fn(), publishSpaceChange },
        env: {
          webOrigin: "http://localhost:5173",
          defaultProvider: "fake",
          defaultModel: "fake",
        },
        dataDir: "/tmp/plugin-db-test",
      } as unknown as RouterDeps),
      { context: { actor: asActor } },
    );
  const source = "https://github.com/example/plugin";
  const asActor = (fn: () => Promise<void>) => () => runAsTenant(actor, fn);
  async function input() {
    return {
      source: `${source}@${sha}`,
      name: "Example",
      config: {},
      pluginDigest: (await previewPluginInstall({ source, fetcher })).digest,
    };
  }
  beforeAll(() =>
    runAsSystem("plugin install fixture", async () => {
      db = createDb(process.env.DATABASE_URL!);
      prisma = withSecretPersistence(db.prisma, secrets);
      const userId = `plugin-user-${suffix}`;
      const spaceId = `plugin-space-${suffix}`;
      await prisma.user.create({
        data: {
          id: userId,
          name: "Plugin Test",
          email: `${userId}@example.test`,
          emailVerified: false,
        },
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          name: "Plugin Test",
          slug: organizationId,
          createdAt: new Date(),
        },
      });
      await prisma.space.create({
        data: {
          id: spaceId,
          organizationId,
          name: "General",
          isDefault: true,
          createdByUserId: userId,
        },
      });
      await prisma.user.create({
        data: {
          id: teammateId,
          name: "Plugin Teammate",
          email: teammate.email,
          emailVerified: false,
        },
      });
      await prisma.member.createMany({
        data: [
          { id: `admin-${suffix}`, organizationId, userId, role: "admin", createdAt: new Date() },
          {
            id: `member-${suffix}`,
            organizationId,
            userId: teammateId,
            role: "member",
            createdAt: new Date(),
          },
        ],
      });
      await prisma.space.create({
        data: { id: teammateSpaceId, organizationId, name: "Teammate Space" },
      });
      await prisma.spaceMember.upsert({
        where: { spaceId_userId: { spaceId: teammateSpaceId, userId: teammateId } },
        create: {
          id: `teammate-space-member-${suffix}`,
          organizationId,
          spaceId: teammateSpaceId,
          userId: teammateId,
          createdAt: new Date(),
        },
        update: {},
      });
      actor = { spaceId, userId, email: `${userId}@example.test`, isDeploymentOwner: false };
    }),
  );
  afterAll(() =>
    runAsSystem("plugin install fixture", async () => {
      if (prisma) {
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { in: [actor.userId, teammateId] } } });
        await prisma.$disconnect();
        await db.pool.end();
      }
      await secrets.close();
    }),
  );

  describe("personal and organization installs of the same plugin", () => {
    let personalId: string;
    let sharedId: string;
    const asMember = (fn: () => Promise<void>) => () => runAsTenant(teammate, fn);
    const sharedRequest = async () => ({
      kind: "plugin" as const,
      ...(await input()),
      organization: true,
    });

    beforeAll(
      asActor(async () => {
        const request = await sharedRequest();
        personalId = (await client().capabilities.install({ ...request, organization: false })).id;
        sharedId = (await client().capabilities.install(request)).id;
      }),
    );
    afterAll(
      asActor(async () => {
        if (sharedId) await client().capabilities.remove({ id: sharedId });
        if (personalId) await client().capabilities.remove({ id: personalId });
      }),
    );

    it(
      "rejects a second organization install",
      asActor(async () => {
        await expect(client().capabilities.install(await sharedRequest())).rejects.toMatchObject({
          code: "CONFLICT",
        });
      }),
    );
    it(
      "lists only the shared install in a teammate's Space",
      asMember(async () => {
        expect(
          (await client(teammate).capabilities.list()).filter((row) => row.source === source),
        ).toEqual([
          expect.objectContaining({ id: sharedId, organization: true, manageable: false }),
        ]);
      }),
    );
    it(
      "exposes the shared connector in a teammate's Space",
      asMember(async () => {
        expect(await client(teammate).mcp.servers.list()).toContainEqual(
          expect.objectContaining({
            installId: sharedId,
            organization: true,
            allBots: true,
            manageable: false,
            hasSecret: true,
          }),
        );
      }),
    );
    it(
      "lets a teammate read the installed skill",
      asMember(async () => {
        expect(
          await skillReadFromTool(prisma, teammate, { name: "plugin-test-skill" }),
        ).toMatchObject({
          content: expect.stringContaining("Follow these steps."),
        });
      }),
    );
    it(
      "refuses a member's organization install",
      asMember(async () => {
        await expect(
          client(teammate).capabilities.install(await sharedRequest()),
        ).rejects.toMatchObject({ code: "FORBIDDEN" });
      }),
    );
    it(
      "hides the shared parts editor from a member",
      asMember(async () => {
        await expect(
          client(teammate).capabilities.pluginParts({ id: sharedId, parts: ["skills"] }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      }),
    );
    it(
      "preserves the shared install after a member requests removal",
      asMember(async () => {
        const member = client(teammate);
        await expect(member.capabilities.remove({ id: sharedId })).rejects.toMatchObject({
          code: "FORBIDDEN",
        });
        expect(await member.capabilities.list()).toContainEqual(
          expect.objectContaining({ id: sharedId }),
        );
      }),
    );
  });

  it(
    "refreshes the account's capabilities when changing a personal plugin's parts",
    asActor(async () => {
      const rpc = client();
      const install = await rpc.capabilities.install({ kind: "plugin", ...(await input()) });
      try {
        publishSpaceChange.mockClear();
        await rpc.capabilities.pluginParts({ id: install.id, parts: ["skills"] });
        expect(publishSpaceChange.mock.calls).toEqual([
          [accountCapabilitiesChangesScope(actor.userId), "capabilities"],
        ]);
      } finally {
        await rpc.capabilities.remove({ id: install.id });
      }
    }),
  );

  it(
    "rejects an organization connector endpoint already installed by a different source",
    asActor(async () => {
      const rpc = client();
      const request = { kind: "plugin" as const, ...(await input()), organization: true };
      const installed = await rpc.capabilities.install(request);
      try {
        await expect(
          rpc.capabilities.install({
            ...request,
            source: `https://github.com/example/another-plugin@${sha}`,
            pluginParts: ["connector"],
          }),
        ).rejects.toMatchObject({ code: "MCP_SERVER_IN_ORGANIZATION" });
      } finally {
        await rpc.capabilities.remove({ id: installed.id });
      }
    }),
  );

  it(
    "dismisses an organization plugin's approval in another Space when removing its connector",
    asActor(async () => {
      const rpc = client();
      const install = await rpc.capabilities.install({
        kind: "plugin",
        ...(await input()),
        organization: true,
      });
      const server = await prisma.mcpServer.findFirstOrThrow({ where: { installId: install.id } });
      const card = await runAsTenant(teammate, async () => {
        const bot = await prisma.bot.create({
          data: { ...actorScope(teammate), name: "Approval bot", color: "blue" },
        });
        const thread = await prisma.thread.create({
          data: { ...actorScope(teammate), botId: bot.id },
        });
        const message = await prisma.message.create({
          data: {
            threadId: thread.id,
            botId: bot.id,
            seq: 0,
            role: "bot",
            blocks: [
              { kind: "mcp_approval", name: "Example", serverId: server.id, status: "pending" },
            ],
          },
        });
        return { bot, message, thread };
      });
      try {
        await rpc.capabilities.pluginParts({ id: install.id, parts: ["skills"] });
        await runAsTenant(teammate, async () => {
          const message = await prisma.message.findUniqueOrThrow({
            where: { id: card.message.id },
          });
          expect(message.blocks).toMatchObject([{ status: "dismissed" }]);
          const event = await prisma.event.findFirstOrThrow({
            where: { threadId: card.thread.id },
          });
          expect(event).toMatchObject({
            spaceId: teammate.spaceId,
            type: "thread.message.updated",
          });
        });
      } finally {
        await rpc.capabilities.remove({ id: install.id });
        await runAsTenant(teammate, () => prisma.bot.delete({ where: { id: card.bot.id } }));
      }
    }),
  );

  it(
    "lets members read a shared standalone skill and reserves edits for admins",
    asActor(async () => {
      const rpc = client();
      const skill = await rpc.agentSkills.create({
        name: "shared-standalone",
        description: "Shared instructions",
        organization: true,
      });
      try {
        expect(skill).toMatchObject({ organization: true, readOnly: false });
        await runAsTenant(teammate, async () => {
          const member = client(teammate);
          expect(await member.agentSkills.get({ skillId: skill.id })).toMatchObject({
            organization: true,
            readOnly: true,
          });
          await expect(
            member.agentSkills.update({ skillId: skill.id, description: "Unauthorized" }),
          ).rejects.toMatchObject({ code: "FORBIDDEN" });
        });
        expect(
          await rpc.agentSkills.update({ skillId: skill.id, description: "Revised" }),
        ).toMatchObject({ description: "Revised" });
      } finally {
        await rpc.agentSkills.remove({ skillId: skill.id });
      }
    }),
  );

  it(
    "renames organization skill references according to each routine's visible skills",
    asActor(async () => {
      const rpc = client();
      const name = "Shared review";
      const destination = "Weekly review";
      const shared = await rpc.agentSkills.create({
        name,
        description: "Shared instructions",
        organization: true,
      });
      const fixtures = await runAsSystem("routine skill rename fixture", async () => {
        const ownerBot = await prisma.bot.create({
          data: { ...actorScope(actor), name: "Owner bot", color: "blue" },
        });
        const teammateBot = await prisma.bot.create({
          data: { ...actorScope(teammate), name: "Teammate bot", color: "blue" },
        });
        const ownerRoutine = await prisma.routine.create({
          data: {
            ...actorScope(actor),
            botId: ownerBot.id,
            name: "Owner routine",
            prompt: "Run @Shared review, then @Shared review tools.",
            crons: [],
          },
        });
        const teammateRoutine = await prisma.routine.create({
          data: {
            ...actorScope(teammate),
            botId: teammateBot.id,
            name: "Teammate routine",
            prompt: "Run @Shared review.",
            crons: [],
          },
        });
        const longer = await prisma.agentSkill.create({
          data: { ...actorScope(actor), name: "Shared review tools", description: "", content: "" },
        });
        const shadow = await prisma.agentSkill.create({
          data: { ...actorScope(teammate), name: name.toLowerCase(), description: "", content: "" },
        });
        const destinationShadow = await prisma.agentSkill.create({
          data: { ...actorScope(actor), name: destination, description: "", content: "" },
        });
        return {
          ownerBot,
          teammateBot,
          ownerRoutine,
          teammateRoutine,
          longer,
          shadow,
          destinationShadow,
        };
      });
      try {
        await expect(
          rpc.agentSkills.update({ skillId: shared.id, name: destination }),
        ).rejects.toMatchObject({ code: "CONFLICT" });
        expect(await rpc.agentSkills.get({ skillId: shared.id })).toMatchObject({ name });
        await prisma.agentSkill.delete({ where: { id: fixtures.destinationShadow.id } });
        await rpc.agentSkills.update({ skillId: shared.id, name: destination });
        await runAsSystem("check routine skill references", async () => {
          expect(
            await prisma.routine.findUniqueOrThrow({ where: { id: fixtures.ownerRoutine.id } }),
          ).toMatchObject({ prompt: "Run @Weekly review, then @Shared review tools." });
          expect(
            await prisma.routine.findUniqueOrThrow({ where: { id: fixtures.teammateRoutine.id } }),
          ).toMatchObject({ prompt: "Run @Shared review." });
        });
        await runAsTenant(teammate, async () => {
          await client(teammate).agentSkills.update({
            skillId: fixtures.shadow.id,
            content: buildSkillMd({
              name: "Personal review",
              description: "Personal instructions",
              body: "",
            }),
          });
          expect(
            await prisma.routine.findUniqueOrThrow({ where: { id: fixtures.teammateRoutine.id } }),
          ).toMatchObject({ prompt: "Run @Personal review." });
          await prisma.routine.update({
            where: { id: fixtures.teammateRoutine.id },
            data: { prompt: "Run @Weekly review." },
          });
        });
        await rpc.agentSkills.update({ skillId: shared.id, name: "Monthly review" });
        await runAsTenant(teammate, async () => {
          expect(
            await prisma.routine.findUniqueOrThrow({ where: { id: fixtures.teammateRoutine.id } }),
          ).toMatchObject({ prompt: "Run @Monthly review." });
        });
      } finally {
        await rpc.agentSkills.remove({ skillId: shared.id });
        await runAsSystem("remove routine skill rename fixture", async () => {
          await prisma.bot.deleteMany({
            where: { id: { in: [fixtures.ownerBot.id, fixtures.teammateBot.id] } },
          });
          await prisma.agentSkill.deleteMany({
            where: {
              id: { in: [fixtures.longer.id, fixtures.shadow.id, fixtures.destinationShadow.id] },
            },
          });
        });
      }
    }),
  );

  it(
    "installs immutable read-only skills and encrypted native MCP rows, then fully uninstalls",
    asActor(async () => {
      const rpc = client();
      const preview = await rpc.capabilities.pluginPreview({ source });
      const install = await rpc.capabilities.install({
        kind: "plugin",
        source: `${source}@${sha}`,
        name: "Example",
        config: {},
        pluginDigest: preview.digest,
      });
      const skill = await prisma.agentSkill.findFirstOrThrow({
        where: { installId: install.id },
      });
      const server = await prisma.mcpServer.findFirstOrThrow({
        where: { installId: install.id },
      });
      expect(install.version).toBe(sha);
      expect(skill.source).toBe("plugin");
      const service = createAgentSkillsService(prisma);
      expect((await service.get(actor, { skillId: skill.id })).readOnly).toBe(true);
      await expect(service.remove(actor, skill.id)).rejects.toThrow();
      expect(await prisma.botMcpServer.count({ where: { serverId: server.id } })).toBe(0);
      const secret = await prisma.secret.findUniqueOrThrow({ where: { id: server.secretId! } });
      expect(secret.ciphertext).not.toContain("fake-package-tenant");
      expect(JSON.parse(await secrets.load(secret.ciphertext, secret.id)).headers).toEqual({
        "X-Tenant": "fake-package-tenant",
      });
      expect(JSON.stringify(install.config)).not.toContain("fake-package-tenant");
      expect(server.headers).toEqual({ "X-Tenant": true });
      expect(await rpc.mcp.servers.list()).toContainEqual(
        expect.objectContaining({ id: server.id, oauthStatus: "none", hasSecret: true }),
      );
      // OAuth state and per-bot assignments must not survive uninstall either.
      await prisma.mcpOAuthSession.create({
        data: {
          id: randomUUID(),
          spaceId: actor.spaceId,
          userId: actor.userId,
          serverId: server.id,
          endpoint: server.endpoint!,
          redirectUri: "http://localhost:5173/mcp/oauth/callback",
          oauthCiphertext: "encrypted-pending-state",
        },
      });
      const bot = await prisma.bot.create({
        data: { spaceId: actor.spaceId, userId: actor.userId, name: "Test", color: "blue" },
      });
      await prisma.botMcpServer.create({
        data: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          botId: bot.id,
          serverId: server.id,
        },
      });
      expect(await client().capabilities.remove({ id: install.id })).toEqual({ ok: true });
      expect(await prisma.capabilityInstall.findUnique({ where: { id: install.id } })).toBeNull();
      expect(await prisma.agentSkill.count({ where: { installId: install.id } })).toBe(0);
      expect(await prisma.mcpServer.count({ where: { installId: install.id } })).toBe(0);
      expect(await prisma.secret.findUnique({ where: { id: secret.id } })).toBeNull();
      expect(await prisma.mcpOAuthSession.count({ where: { serverId: server.id } })).toBe(0);
      expect(await prisma.botMcpServer.count({ where: { serverId: server.id } })).toBe(0);
    }),
  );
  it(
    "rolls back parent, skill and encrypted secret rows if a child write fails",
    asActor(async () => {
      const before = await prisma.secret.count({ where: { userId: actor.userId } });
      const fault = new Proxy(prisma, {
        get(target, key) {
          if (key === "$transaction")
            return (run: (tx: unknown) => Promise<unknown>) =>
              target.$transaction((tx) =>
                run(
                  new Proxy(tx, {
                    get(t, k) {
                      if (k === "mcpServer")
                        return {
                          create: async () => {
                            throw new Error("injected child failure");
                          },
                        };
                      return Reflect.get(t, k);
                    },
                  }),
                ),
              );
          return Reflect.get(target, key);
        },
      });
      await expect(
        installPlugin({ ...deps(), prisma: fault }, actor, await input()),
      ).rejects.toThrow("injected child failure");
      expect(
        await prisma.capabilityInstall.count({ where: { userId: actor.userId, kind: "plugin" } }),
      ).toBe(0);
      expect(
        await prisma.agentSkill.count({ where: { userId: actor.userId, source: "plugin" } }),
      ).toBe(0);
      expect(await prisma.secret.count({ where: { userId: actor.userId } })).toBe(before);
    }),
  );
  it(
    "serializes concurrent installs and does not let another actor remove them",
    asActor(async () => {
      const args = await input();
      const results = await Promise.allSettled([
        installPlugin(deps(), actor, args),
        installPlugin(deps(), actor, args),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      const install = await prisma.capabilityInstall.findFirstOrThrow({
        where: { userId: actor.userId, kind: "plugin" },
      });
      await client({ ...actor, userId: "other-user" }).capabilities.remove({ id: install.id });
      expect(
        await prisma.capabilityInstall.findUnique({ where: { id: install.id } }),
      ).not.toBeNull();
      await client().capabilities.remove({ id: install.id });
    }),
  );
  it(
    "adds and removes a plugin's connector and skills as separate parts",
    asActor(async () => {
      const rpc = client();
      const preview = await rpc.capabilities.pluginPreview({ source });
      const install = await rpc.capabilities.install({
        kind: "plugin",
        source: `${source}@${sha}`,
        name: "Example",
        config: {},
        pluginDigest: preview.digest,
        pluginParts: ["skills"],
      });
      expect(await prisma.mcpServer.count({ where: { installId: install.id } })).toBe(0);
      expect(await prisma.agentSkill.count({ where: { installId: install.id } })).toBe(1);
      const both = await rpc.capabilities.pluginParts({
        id: install.id,
        parts: ["skills", "connector"],
      });
      expect(both.install?.config).toMatchObject({ parts: ["skills", "connector"] });
      const server = await prisma.mcpServer.findFirstOrThrow({
        where: { installId: install.id },
      });
      expect(server.secretId).not.toBeNull();
      const connectorOnly = await rpc.capabilities.pluginParts({
        id: install.id,
        parts: ["connector"],
      });
      expect(connectorOnly.install?.config).toMatchObject({ parts: ["connector"] });
      expect(await prisma.agentSkill.count({ where: { installId: install.id } })).toBe(0);
      expect(await prisma.mcpServer.count({ where: { installId: install.id } })).toBe(1);
      expect(await rpc.capabilities.pluginParts({ id: install.id, parts: [] })).toEqual({
        install: null,
      });
      expect(await prisma.capabilityInstall.findUnique({ where: { id: install.id } })).toBeNull();
      expect(await prisma.mcpServer.count({ where: { installId: install.id } })).toBe(0);
      expect(await prisma.secret.findUnique({ where: { id: server.secretId! } })).toBeNull();
    }),
  );
});
