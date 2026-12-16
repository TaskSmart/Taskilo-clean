import { randomBytes, randomUUID } from "node:crypto";
import { AccountExportRecordSchema } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readAccountExport } from "./account/account-export.js";
import { createDb } from "./database/client.js";
import { asSystem, currentDbContext, runAsSystem, runAsTenant } from "./database/row-security.js";
import { LocalKeyProvider } from "./encryption/content-keys.js";
import { createOrganizationForUser } from "./spaces/organizations.js";
import { createSpaceForMember } from "./spaces/spaces.js";

async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

const url = process.env.TASKILO_ACCOUNT_EXPORT_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Account export tests require a disposable local taskilo_* database");

describe.skipIf(!url)("account export privacy (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [],
    orgs: string[] = [];
  beforeAll(() => {
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "export-test", key: randomBytes(32) }]),
      encryptContent: true,
    });
    system = asSystem(db.prisma, "encrypted account export fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await system.chatGroupMember.deleteMany({
      where: { group: { space: { organizationId: { in: orgs } } } },
    });
    const spaces = await system.space.findMany({
      where: { organizationId: { in: orgs } },
      select: { id: true },
    });
    await system.organization.deleteMany({ where: { id: { in: orgs } } });
    await system.spaceKey.deleteMany({
      where: {
        spaceId: {
          in: spaces
            .flatMap((s) => [s.id, `vault:${s.id}`])
            .concat(users.map((id) => `user:${id}`)),
        },
      },
    });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function fixture() {
    const owner = randomUUID(),
      peer = randomUUID();
    users.push(owner, peer);
    for (const id of [owner, peer])
      await system.user.create({
        data: { id, name: "Exporter", email: `${id}@example.test`, emailVerified: false },
      });
    const org = await createOrganizationForUser(db.prisma, { userId: owner, name: "Export" });
    const otherOrg = await createOrganizationForUser(db.prisma, { userId: peer, name: "Other" });
    orgs.push(org.id, otherOrg.id);
    const spaceId = org.id;
    await system.member.create({
      data: {
        id: randomUUID(),
        organizationId: org.id,
        userId: peer,
        role: "member",
        createdAt: new Date(),
      },
    });
    const second = await createSpaceForMember(db.prisma, {
      currentSpaceId: spaceId,
      userId: owner,
      name: "Second",
    });
    async function bot(userId: string = owner, space: string = spaceId) {
      return system.bot.create({
        data: {
          spaceId: space,
          userId,
          name: "Assistant",
          title: "Portable title",
          color: "blue",
          instructions: "Private instructions",
          selfUpdateInstructions: true,
          dailyCheckIns: true,
          instructionHistory: [
            {
              id: randomUUID(),
              instructions: "Previous instructions",
              reason: "Edit",
              createdAt: new Date().toISOString(),
            },
          ],
          pendingInstructionsRunId: "not-portable-run",
          thread: { create: { spaceId: space, userId } },
        },
        include: { thread: true },
      });
    }
    const own = await bot(),
      privatePeer = await bot(peer);
    await bot(owner, second.id);
    await bot(peer, otherOrg.id);
    const ownArtifact = await system.artifact.create({
      data: {
        spaceId,
        userId: owner,
        botId: own.id,
        name: "Mine",
        mimeType: "text/plain",
        hash: "fixture-hash",
        size: 4,
        storageKey: `own-${randomUUID()}`,
      },
    });
    await system.artifact.create({
      data: {
        spaceId,
        userId: peer,
        botId: privatePeer.id,
        name: "Peer private",
        mimeType: "text/plain",
        hash: "fixture-hash",
        size: 4,
        storageKey: `peer-${randomUUID()}`,
      },
    });
    const computer = await system.computer.create({
      data: { spaceId, userId: owner, kind: "fake", scopeKey: randomUUID(), homeKey: randomUUID() },
    });
    await system.bot.update({ where: { id: own.id }, data: { computerId: computer.id } });
    const page = await system.page.create({
      data: {
        spaceId,
        userId: owner,
        botId: own.id,
        title: "My page",
        visibility: "link",
        shareTokenHash: randomUUID(),
      },
    });
    await system.pageVersion.create({
      data: {
        pageId: page.id,
        version: 1,
        title: "My page",
        source: "export default function Page() { return <p>Hello</p>; }",
        code: "fixture viewer",
      },
    });
    await system.agentSkill.createMany({
      data: [
        {
          spaceId,
          userId: owner,
          name: "Own references",
          description: "Own",
          content: "Read own.md",
          files: { "own.md": "OWNER REFERENCE" },
        },
        {
          spaceId,
          userId: peer,
          name: "Peer references",
          description: "Peer",
          content: "Read peer.md",
          files: { "peer.md": "PEER REFERENCE" },
        },
        {
          spaceId,
          userId: owner,
          name: "Installed references",
          description: "Plugin",
          content: "Read plugin.md",
          source: "plugin",
          files: { "plugin.md": "PLUGIN REFERENCE" },
        },
      ],
    });
    const source = () => readAccountExport(db.prisma, owner);
    return {
      owner,
      peer,
      spaceId,
      second: second.id,
      otherOrg: otherOrg.id,
      own,
      privatePeer,
      ownArtifact,
      computer,
      page,
      source,
    };
  }

  it("exports only joined live Spaces and the member's own decrypted content", async () => {
    const f = await fixture();
    await runAsTenant({ userId: f.owner, spaceId: f.spaceId }, async () => {
      const source = await f.source();
      expect(source.spaces.map((s) => s.id).sort()).toEqual([f.spaceId, f.second].sort());
      const space = source.spaces.find((s) => s.id === f.spaceId)!;
      const records = await collect(space.records());
      expect(records.every((r) => AccountExportRecordSchema.safeParse(r).success)).toBe(true);
      const bot = records.find((r) => r.type === "bot" && r.id === f.own.id);
      expect(bot).toMatchObject({
        title: "Portable title",
        instructions: "Private instructions",
        selfUpdateInstructions: true,
        dailyCheckIns: true,
        instructionHistory: [{ instructions: "Previous instructions" }],
      });
      expect(bot).not.toHaveProperty("modelCredentialId");
      expect(bot).not.toHaveProperty("pendingInstructionsRunId");
      expect(records.some((r) => r.id === f.privatePeer.id)).toBe(false);
      expect(records.filter((record) => record.type === "agent_skill")).toEqual([
        expect.objectContaining({ name: "Own references", files: { "own.md": "OWNER REFERENCE" } }),
      ]);
      expect(JSON.stringify(records)).not.toContain("PEER REFERENCE");
      expect(JSON.stringify(records)).not.toContain("PLUGIN REFERENCE");
      const page = records.find((r) => r.type === "page" && r.id === f.page.id)!;
      expect(
        records.find((r) => r.type === "page_version" && r.pageId === f.page.id),
      ).toMatchObject({ source: expect.stringContaining("Hello") });
      expect(page).not.toHaveProperty("visibility");
      expect(page).not.toHaveProperty("shareTokenHash");
      expect(page).not.toHaveProperty("shareSecretId");
      expect(await collect(space.artifacts())).toEqual([
        { id: f.ownArtifact.id, storageKey: f.ownArtifact.storageKey },
      ]);
      expect(await space.homes()).toEqual([
        { botId: f.own.id, homeKey: f.computer.homeKey, computerScope: f.computer.scope },
      ]);
      expect(currentDbContext()).toEqual({ kind: "tenant", userId: f.owner, spaceId: f.spaceId });
    });
    const raw = await runAsSystem("verify export fixture encryption", () =>
      db.pool.query('SELECT source FROM page_versions WHERE "pageId"=$1', [f.page.id]),
    );
    expect(raw.rows[0].source).toMatch(/^rkz1:/);
    expect(raw.rows[0].source).not.toContain("Hello");
  });

  it("paginates conversation history without omissions or duplicating message sequences", async () => {
    const f = await fixture();
    await system.message.createMany({
      data: Array.from({ length: 205 }, (_, seq) => ({
        threadId: f.own.thread!.id,
        seq,
        role: "user",
        blocks: [{ kind: "text", text: `Message ${seq}` }],
      })),
    });
    const space = (await f.source()).spaces.find((s) => s.id === f.spaceId)!;
    const messages = (await collect(space.records())).filter((r) => r.type === "message");
    expect(messages.map((m) => m.seq)).toEqual(Array.from({ length: 205 }, (_, i) => i));
    expect(messages[204]!.blocks).toEqual([{ kind: "text", text: "Message 204" }]);
  });

  it("requires organization membership even when an old Space membership remains", async () => {
    const f = await fixture();
    const source = await f.source();
    await system.member.deleteMany({ where: { userId: f.owner, organizationId: f.spaceId } });
    expect((await f.source()).spaces).toHaveLength(0);
    await expect(source.spaces[0]!.records().next()).rejects.toThrow();
  });

  it("rechecks membership after inventory and before the first streamed record", async () => {
    const f = await fixture();
    const space = (await f.source()).spaces.find((s) => s.id === f.spaceId)!;
    await system.spaceMember.delete({
      where: { spaceId_userId: { spaceId: f.spaceId, userId: f.owner } },
    });
    await expect(space.records().next()).rejects.toThrow("Resource not found");
    await expect(space.homes()).rejects.toThrow("Resource not found");
  });

  it("stops buffered records and artifact handles after membership is revoked", async () => {
    const f = await fixture();
    const space = (await f.source()).spaces.find((s) => s.id === f.spaceId)!;
    await collect(space.records());
    const records = space.records();
    await records.next();
    await system.spaceMember.delete({
      where: { spaceId_userId: { spaceId: f.spaceId, userId: f.owner } },
    });
    await expect(records.next()).rejects.toThrow("Resource not found");
    await expect(space.artifacts().next()).rejects.toThrow("Resource not found");
  });

  it("rejects a source after its owner role is downgraded", async () => {
    const f = await fixture();
    const space = (await f.source()).spaces.find((s) => s.id === f.spaceId)!;
    const records = space.records();
    await records.next();
    await system.spaceMember.update({
      where: { spaceId_userId: { spaceId: f.spaceId, userId: f.owner } },
      data: { role: "member" },
    });
    await expect(records.next()).rejects.toThrow("Resource not found");
  });

  it("excludes deleting Spaces and rejects the entire claimed organization, including expired claims", async () => {
    const f = await fixture();
    const space = (await f.source()).spaces.find((s) => s.id === f.spaceId)!;
    await system.space.update({ where: { id: f.second }, data: { deletingAt: new Date(0) } });
    expect((await f.source()).spaces.map((s) => s.id)).toEqual([f.spaceId]);
    await system.space.update({
      where: { id: f.second },
      data: { deletionClaimId: `organization-deletion:${randomUUID()}` },
    });
    expect((await f.source()).spaces).toEqual([]);
    await expect(space.assertAccess()).rejects.toThrow("Resource not found");
  });
});
