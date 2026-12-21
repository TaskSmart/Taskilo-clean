import { randomBytes, randomUUID } from "node:crypto";
import { MCP_APP_MIME_TYPE } from "@rakazo/contracts";
import { createDb, LocalKeyProvider } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSpaceArtifacts, resolveSendAttachments } from "./content/artifacts.js";
import { querySpaceSearch } from "./content/search.js";

const url = process.env.TASKILO_CONTENT_TEST_DATABASE_URL;
if (url && !new URL(url).pathname.startsWith("/taskilo_content_"))
  throw new Error("Use a dedicated content test database");
const postgres = url ? describe : describe.skip;
postgres("encrypted app search (PostgreSQL)", () => {
  const suffix = randomUUID();
  const userId = `search-user-${suffix}`;
  const organizationId = `search-org-${suffix}`;
  const spaceId = `search-space-${suffix}`;
  const botId = `search-bot-${suffix}`;
  const threadId = `search-thread-${suffix}`;
  const groupId = `search-group-${suffix}`;
  const groupThreadId = `search-group-thread-${suffix}`;
  const actor = { spaceId, userId, email: "search@example.test", isDeploymentOwner: false };
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "search-fixture", key: randomBytes(32) }]),
      encryptContent: true,
    });
    await db.prisma.user.create({
      data: {
        id: userId,
        name: "Search fixture",
        email: `${userId}@example.test`,
        emailVerified: false,
      },
    });
    await db.prisma.organization.create({
      data: {
        id: organizationId,
        name: "Search fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await db.prisma.space.create({ data: { id: spaceId, organizationId, name: "General" } });
    await db.prisma.bot.create({
      data: { id: botId, spaceId, userId, name: "Fixture", color: "ink" },
    });
    await db.prisma.thread.create({ data: { id: threadId, spaceId, userId, botId } });
    await db.prisma.chatGroup.create({
      data: { id: groupId, spaceId, userId, name: "Fixture group" },
    });
    await db.prisma.thread.create({ data: { id: groupThreadId, spaceId, userId, groupId } });
    await db.prisma.message.create({
      data: {
        id: `match-${suffix}`,
        threadId,
        seq: 1,
        role: "user",
        blocks: [{ kind: "text", text: "MARIGOLD Friday confirmed" }],
        createdAt: new Date("2026-01-01"),
      },
    });
    await db.prisma.message.create({
      data: {
        id: `group-match-${suffix}`,
        threadId: groupThreadId,
        seq: 1,
        role: "user",
        blocks: [{ kind: "text", text: "MARIGOLD Friday group" }],
      },
    });
    await db.prisma.message.createMany({
      data: Array.from({ length: 110 }, (_, index) => ({
        threadId,
        seq: index + 100,
        role: "user",
        blocks: [{ kind: "text", text: "Friday followed by MARIGOLD" }],
        createdAt: new Date("2026-02-01"),
      })),
    });
  });
  afterAll(async () => {
    try {
      await db?.prisma.organization.deleteMany({ where: { id: organizationId } });
      await db?.prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await db?.prisma.$disconnect();
      await db?.pool.end();
    }
  });
  it("continues beyond a false-candidate page and decrypts direct and group results", async () => {
    const results = await querySpaceSearch(db.prisma, actor, "MARIGOLD Friday");
    expect(results.map((hit) => hit.messageId)).toEqual([
      `match-${suffix}`,
      `group-match-${suffix}`,
    ]);
    expect(results[0]!.snippet).toContain("MARIGOLD Friday");
  });
  it("does not cross member or Space boundaries", async () => {
    expect(
      await querySpaceSearch(db.prisma, { ...actor, userId: "other-member" }, "MARIGOLD"),
    ).toEqual([]);
    expect(
      await querySpaceSearch(db.prisma, { ...actor, spaceId: "other-space" }, "MARIGOLD"),
    ).toEqual([]);
  });
  it("handles short and wildcard queries without returning unrelated text", async () => {
    await db.prisma.message.create({
      data: { threadId, seq: 300, role: "user", blocks: [{ kind: "text", text: "50% done" }] },
    });
    expect(
      (await querySpaceSearch(db.prisma, actor, "50% done")).map((hit) => hit.snippet),
    ).toEqual(["50% done"]);
    expect((await querySpaceSearch(db.prisma, actor, "%")).map((hit) => hit.snippet)).toEqual([
      "50% done",
    ]);
    expect(await querySpaceSearch(db.prisma, actor, "absent")).toEqual([]);
  });
  it("hides encrypted app documents from file galleries and rejects file attachment reuse", async () => {
    const hiddenId = `hidden-app-${suffix}`;
    const visibleId = `visible-file-${suffix}`;
    const common = { spaceId, userId, botId, name: "app payload", size: 20, hash: "test-hash" };
    await db.prisma.artifact.createMany({
      data: [
        { ...common, id: hiddenId, mimeType: MCP_APP_MIME_TYPE, storageKey: hiddenId },
        { ...common, id: visibleId, mimeType: "text/plain", storageKey: visibleId },
      ],
    });
    const page = await listSpaceArtifacts({ prisma: db.prisma }, actor, {});
    expect(page.items.map((item) => item.id)).toContain(visibleId);
    expect(page.items.map((item) => item.id)).not.toContain(hiddenId);
    await expect(
      resolveSendAttachments({ prisma: db.prisma }, actor, botId, [hiddenId]),
    ).rejects.toThrow();
    await db.prisma.message.create({
      data: {
        id: `encrypted-app-${suffix}`,
        threadId,
        seq: 9999,
        role: "bot",
        blocks: [
          {
            kind: "app",
            artifactId: hiddenId,
            server: "Forecast",
            tool: "forecast",
            toolArguments: { city: "private-city" },
            toolResult: { content: [{ type: "text", text: "private-forecast" }] },
          },
        ],
      },
    });
    const raw = await db.pool.query("SELECT blocks FROM messages WHERE id = $1", [
      `encrypted-app-${suffix}`,
    ]);
    expect(JSON.stringify(raw.rows)).not.toContain("private-city");
    expect(JSON.stringify(raw.rows)).not.toContain("private-forecast");
    const restored = await db.prisma.message.findUniqueOrThrow({
      where: { id: `encrypted-app-${suffix}` },
    });
    expect(restored.blocks).toEqual([
      expect.objectContaining({ kind: "app", toolArguments: { city: "private-city" } }),
    ]);
  });
});
