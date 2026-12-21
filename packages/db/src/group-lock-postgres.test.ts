import { randomUUID } from "node:crypto";
import { deferred } from "@rakazo/core/test-async";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb } from "./database/client.js";
import { createGroupRepos, lockOwnedGroup } from "./spaces/groups.js";
import { appendEventInTransaction } from "./threads/events.js";
import { createThreadMessageInTransaction } from "./threads/messages.js";

const databaseUrl = process.env.TASKILO_GROUP_LOCK_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_vault_")
  )
    throw new Error("Group lock acceptance requires a disposable local taskilo_vault_* database");
}
describe.skipIf(!databaseUrl)("group and thread lock order (PostgreSQL)", () => {
  const db = databaseUrl
    ? createDb(databaseUrl, { applicationName: "taskilo-group-lock-acceptance" })
    : null;
  const prefix = `group-lock-${randomUUID()}`;
  const userId = `${prefix}-user`,
    spaceId = `${prefix}-space`,
    organizationId = `${prefix}-org`,
    botId = `${prefix}-bot`;
  const actor = { userId, spaceId, email: `${prefix}@example.test`, isDeploymentOwner: false };
  beforeAll(async () => {
    const prisma = db!.prisma;
    await prisma.user.create({ data: { id: userId, email: actor.email, name: "Acceptance" } });
    await prisma.organization.create({
      data: { id: organizationId, name: "Acceptance", slug: organizationId, createdAt: new Date() },
    });
    await prisma.space.create({ data: { id: spaceId, organizationId, name: "Acceptance" } });
    await prisma.bot.create({
      data: { id: botId, userId, spaceId, name: "Acceptance", color: "blue" },
    });
  });
  afterAll(async () => {
    if (!db) return;
    try {
      await db.prisma.organization.deleteMany({ where: { id: organizationId } });
      await db.prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  it.each(["update", "delete"] as const)(
    "allows a concurrent thread writer and group %s to commit",
    async (action) => {
      const { prisma, pool } = db!;
      const group = await prisma.chatGroup.create({
        data: {
          userId,
          spaceId,
          name: "Acceptance",
          members: { create: { botId } },
          thread: { create: { userId, spaceId } },
        },
        include: { thread: true },
      });
      const groupId = group.id,
        threadId = group.thread!.id;
      const probe = await pool.connect();
      let locked!: (id: string) => void;
      const threadLockedDeferred = deferred<string>();
      locked = threadLockedDeferred.resolve;
      const threadLocked = threadLockedDeferred.promise;
      let resume!: () => void;
      const resumedDeferred = deferred<void>();
      resume = resumedDeferred.resolve;
      const resumed = resumedDeferred.promise;
      let writer: Promise<unknown> = Promise.resolve(),
        groupWriter: Promise<unknown> = Promise.resolve();
      try {
        writer = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
            await createThreadMessageInTransaction(tx, {
              threadId,
              role: "bot",
              blocks: [{ kind: "text", text: "done" }],
            });
            const rows = await tx.$queryRaw<
              Array<{ id: string }>
            >`SELECT pg_current_xact_id()::text AS id`;
            locked(rows[0]!.id);
            await resumed;
            await appendEventInTransaction(tx, {
              spaceId,
              threadId,
              botId,
              type: "thread.message.created",
              payload: {},
            });
          },
          { timeout: 8_000 },
        );
        writer.catch(() => undefined);
        const transactionId = await Promise.race([
          threadLocked,
          writer.then(() => {
            throw new Error("Writer ended before obtaining its lock");
          }),
        ]);
        groupWriter =
          action === "delete"
            ? createGroupRepos(prisma).removeGroup(actor, groupId)
            : prisma.$transaction(
                async (tx) => {
                  await lockOwnedGroup(tx, actor, groupId);
                  await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
                  await tx.chatGroup.update({ where: { id: groupId }, data: { name: "Updated" } });
                },
                { timeout: 8_000 },
              );
        groupWriter.catch(() => undefined);
        await vi.waitFor(
          async () => {
            const result = await probe.query(
              "SELECT count(*)::int AS waiting FROM pg_locks WHERE locktype = 'transactionid' AND NOT granted AND transactionid::text = $1",
              [transactionId],
            );
            expect(result.rows[0].waiting).toBeGreaterThan(0);
          },
          { timeout: 3000, interval: 10 },
        );
        resume();
        expect(
          (await Promise.allSettled([writer, groupWriter])).map((result) => result.status),
        ).toEqual(["fulfilled", "fulfilled"]);
        expect(await prisma.chatGroup.count({ where: { id: groupId } })).toBe(
          action === "delete" ? 0 : 1,
        );
      } finally {
        resume();
        await Promise.allSettled([writer, groupWriter]);
        probe.release();
      }
    },
    15_000,
  );
  it("retains the owner restriction when taking the lighter lock", async () => {
    const prisma = db!.prisma;
    const group = await prisma.chatGroup.create({ data: { userId, spaceId, name: "Private" } });
    await expect(
      prisma.$transaction((tx) =>
        lockOwnedGroup(tx, { userId: "another-user", spaceId }, group.id),
      ),
    ).rejects.toThrow();
    expect(await prisma.chatGroup.count({ where: { id: group.id } })).toBe(1);
  });
});
