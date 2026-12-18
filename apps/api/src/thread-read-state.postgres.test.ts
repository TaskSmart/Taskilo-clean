import { randomBytes, randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import {
  asSystem,
  clearThread,
  createDb,
  createGroupRepos,
  createRepos,
  createThreadMessage,
  createThreadMessageInTransaction,
  LocalKeyProvider,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createSpawnedBotWelcome } from "./threads/spawned-bot-welcome.js";
import { setThreadSnooze as snoozeImpl } from "./threads/thread-read-state.js";
import type { ThreadTarget } from "./threads/thread-target.js";
import {
  markThreadRead as readImpl,
  setThreadUnreadState as toggleImpl,
  markThreadUnreadFrom as unreadFromImpl,
} from "./threads/thread-target.js";

const setThreadSnooze = (...args: Parameters<typeof snoozeImpl>) =>
  runAsTenant(args[1], () => snoozeImpl(...args));
const markThreadRead = (...args: Parameters<typeof readImpl>) =>
  runAsTenant(args[1], () => readImpl(...args));
const markThreadUnreadFrom = (...args: Parameters<typeof unreadFromImpl>) =>
  runAsTenant(args[1], () => unreadFromImpl(...args));
const setThreadUnreadState = (...args: Parameters<typeof toggleImpl>) =>
  runAsTenant(args[1], () => toggleImpl(...args));

const url = process.env.TASKILO_MEMBER_READING_API_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Use a disposable local taskilo_* test database");
const postgres = url ? describe : describe.skip;
postgres("thread read cursors (PostgreSQL)", () => {
  const suffix = randomUUID();
  const userId = `read-user-${suffix}`;
  const organizationId = `read-org-${suffix}`;
  const spaceId = `read-space-${suffix}`;
  const actor: Actor = {
    userId,
    spaceId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  };
  let db: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const extraUsers: string[] = [];
  const as = <T>(fn: () => Promise<T>) => runAsTenant(actor, fn);
  beforeAll(async () => {
    const connection = new URL(url!);
    connection.searchParams.set("application_name", `read-cursor-${suffix}`);
    db = createDb(connection.toString(), {
      keyProvider: new LocalKeyProvider([{ id: "read-fixture", key: randomBytes(32) }]),
      encryptContent: true,
    });
    system = asSystem(db.prisma, "read-state API fixture");
    await system.user.create({
      data: { id: userId, name: "Read fixture", email: actor.email, emailVerified: false },
    });
    await system.organization.create({
      data: {
        id: organizationId,
        name: "Read fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await system.member.create({
      data: { id: randomUUID(), organizationId, userId, role: "owner", createdAt: new Date() },
    });
    await system.space.create({ data: { id: spaceId, organizationId, name: "General" } });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId, userId } },
      create: {
        id: randomUUID(),
        organizationId,
        spaceId,
        userId,
        role: "owner",
        createdAt: new Date(),
      },
      update: {},
    });
  });
  afterAll(async () => {
    try {
      await system?.organization.deleteMany({ where: { id: organizationId } });
      await system?.user.deleteMany({ where: { id: { in: [userId, ...extraUsers] } } });
    } finally {
      await db?.prisma.$disconnect();
      await db?.pool.end();
    }
  });
  async function fixture(group = false) {
    const id = randomUUID();
    let target: ThreadTarget;
    if (group) {
      const groupId = `read-group-${id}`;
      await system.chatGroup.create({
        data: { id: groupId, spaceId, userId, name: "Read group" },
      });
      for (const name of ["One", "Two"]) {
        const bot = await system.bot.create({
          data: { spaceId, userId, name, color: "blue", thread: { create: { spaceId, userId } } },
        });
        await system.chatGroupMember.create({ data: { groupId, botId: bot.id } });
      }
      const thread = await system.thread.create({ data: { spaceId, userId, groupId } });
      target = {
        kind: "group",
        groupId,
        groupName: "Read group",
        members: [],
        memberBotIds: [],
        threadId: thread.id,
      };
    } else {
      const bot = await system.bot.create({
        data: { spaceId, userId, name: "Read bot", color: "ink" },
      });
      const thread = await system.thread.create({ data: { spaceId, userId, botId: bot.id } });
      target = {
        kind: "bot",
        botId: bot.id,
        threadId: thread.id,
        bot: await as(() => createRepos(db.prisma).getBot(actor, bot.id)),
      };
    }
    const send = (role: "bot" | "user" = "bot") =>
      as(() =>
        createThreadMessage(db.prisma, {
          threadId: target.threadId,
          role,
          authorUserId: role === "user" ? userId : undefined,
          blocks: [{ kind: "text", text: `Read ${id}` }],
        }),
      );
    return {
      target,
      send,
      state: () =>
        as(async () => ({
          ...(await db.prisma.thread.findUniqueOrThrow({
            where: { id: target.threadId },
            select: { nextMessageSeq: true },
          })),
          ...(await db.prisma.threadRead.findFirst({
            where: { threadId: target.threadId, userId },
          })),
        })),
    };
  }
  it("posts one role-specific welcome when a spawned bot is opened concurrently", async () => {
    const child = await system.bot.create({
      data: {
        spaceId,
        userId,
        name: "Reading bot",
        description: "Helps organize a reading list.",
        instructions: "Internal setup notes.",
        color: "ink",
        spawnKey: randomUUID(),
        thread: { create: { spaceId, userId, nextMessageSeq: 1 } },
      },
      include: { thread: true },
    });
    const threadId = child.thread!.id;
    await system.message.create({
      data: {
        threadId,
        seq: 0,
        role: "system",
        runId: "source-run-fixture",
        blocks: [{ kind: "meta", text: "Created by another bot" }],
      },
    });

    const open = (prisma: typeof db.prisma) =>
      as(async () =>
        createSpawnedBotWelcome(prisma, actor, {
          kind: "bot",
          botId: child.id,
          threadId,
          bot: await createRepos(prisma).getBot(actor, child.id),
        }),
      );
    const events = await Promise.all([open(db.prisma), open(db.prisma)]);
    expect(events.filter((seq) => seq !== null)).toEqual([0]);
    const welcome = await system.message.findUniqueOrThrow({
      where: { threadId_seq: { threadId, seq: 1 } },
    });
    expect(welcome).toMatchObject({
      role: "bot",
      botId: child.id,
      blocks: [
        {
          kind: "text",
          text: "Hi, I’m Reading bot.\n\nHelps organize a reading list.\n\nWhat would you like to start with?",
        },
      ],
    });
  });
  it.each([false, true])(
    "captures the first boundary for bot/group chats (group: %s)",
    async (group) => {
      const f = await fixture(group);
      await f.send("user");
      expect(await markThreadRead(db.prisma, actor, f.target)).toBeNull();
      await f.send();
      await f.send();
      expect(await markThreadRead(db.prisma, actor, f.target)).toBe(0);
      expect(await f.state()).toMatchObject({ unread: false, lastReadSeq: 2, nextMessageSeq: 3 });
      expect(await markThreadRead(db.prisma, actor, f.target)).toBeNull();
      await f.send();
      expect(await f.state()).toMatchObject({ unread: true, lastReadSeq: 2 });
      expect(await markThreadRead(db.prisma, actor, f.target)).toBe(2);
    },
  );
  it("places manual unread at the selected stored message and preserves it for the next open", async () => {
    const f = await fixture();
    await f.send();
    const chosen = await f.send("user");
    await f.send();
    await markThreadRead(db.prisma, actor, f.target);
    await markThreadUnreadFrom(db.prisma, actor, f.target, chosen.id);
    expect(await f.state()).toMatchObject({ unread: true, lastReadSeq: 0 });
    expect(await markThreadRead(db.prisma, actor, f.target)).toBe(0);
  });
  it("keeps a chat-list unread dot without inventing a historical divider", async () => {
    const f = await fixture();
    await f.send();
    await markThreadRead(db.prisma, actor, f.target);
    await setThreadUnreadState(db.prisma, actor, f.target, true);
    expect(await markThreadRead(db.prisma, actor, f.target)).toBeNull();
  });
  async function addMember(memberSpaceId: string) {
    const memberId = randomUUID();
    extraUsers.push(memberId);
    await system.user.create({
      data: {
        id: memberId,
        name: "Member",
        email: `${memberId}@example.test`,
        emailVerified: false,
      },
    });
    await system.member.create({
      data: {
        id: randomUUID(),
        organizationId,
        userId: memberId,
        role: "member",
        createdAt: new Date(),
      },
    });
    await system.spaceMember.upsert({
      where: { spaceId_userId: { spaceId: memberSpaceId, userId: memberId } },
      create: {
        id: randomUUID(),
        organizationId,
        spaceId: memberSpaceId,
        userId: memberId,
        role: "member",
        createdAt: new Date(),
      },
      update: {},
    });

    return {
      ...actor,
      userId: memberId,
      spaceId: memberSpaceId,
      email: `${memberId}@example.test`,
    };
  }
  it("denies a member of the same organization outside the chat's Space", async () => {
    const otherSpaceId = randomUUID();
    await system.space.create({ data: { id: otherSpaceId, organizationId, name: "Other" } });
    const otherActor = await addMember(otherSpaceId);
    const f = await fixture();
    const message = await f.send();
    const before = await f.state();
    expect(await markThreadRead(db.prisma, otherActor, f.target)).toBeNull();
    await setThreadUnreadState(db.prisma, otherActor, f.target, false);
    await setThreadSnooze(
      db.prisma,
      otherActor,
      f.target,
      new Date(Date.now() + 3_600_000).toISOString(),
    );
    await expect(
      markThreadUnreadFrom(db.prisma, otherActor, f.target, message.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      await runAsTenant(otherActor, () => createRepos(db.prisma).listBots(otherActor)),
    ).toEqual([]);
    expect(
      await system.threadRead.count({
        where: { userId: otherActor.userId, threadId: f.target.threadId },
      }),
    ).toBe(0);
    expect(await f.state()).toEqual(before);
  });
  it("shares the bot but keeps read state and snoozes personal until the chat is cleared", async () => {
    const otherActor = await addMember(spaceId);
    const f = await fixture();
    const message = await f.send();
    const before = await f.state();
    const bots = await runAsTenant(otherActor, () => createRepos(db.prisma).listBots(otherActor));
    if (f.target.kind !== "bot") throw new Error("Expected bot fixture");
    expect(bots.map((bot) => bot.id)).toContain(f.target.botId);
    const personal = () =>
      runAsTenant(otherActor, () =>
        db.prisma.threadRead.findMany({
          where: { threadId: f.target.threadId },
          select: { userId: true, unread: true, snoozedUntil: true },
        }),
      );
    expect(await markThreadRead(db.prisma, otherActor, f.target)).toBe(-1);
    await setThreadUnreadState(db.prisma, otherActor, f.target, true);
    const wake = new Date(Date.now() + 3_600_000);
    await setThreadSnooze(db.prisma, otherActor, f.target, wake.toISOString());
    expect(await personal()).toEqual([
      { userId: otherActor.userId, unread: true, snoozedUntil: wake },
    ]);
    await setThreadSnooze(db.prisma, otherActor, f.target, null);
    await setThreadUnreadState(db.prisma, otherActor, f.target, false);
    expect(await personal()).toEqual([
      { userId: otherActor.userId, unread: false, snoozedUntil: null },
    ]);
    await markThreadUnreadFrom(db.prisma, otherActor, f.target, message.id);
    expect(await personal()).toEqual([
      { userId: otherActor.userId, unread: true, snoozedUntil: null },
    ]);
    expect(await f.state()).toEqual(before);
    const botId = f.target.botId;
    await as(() => clearThread(db.prisma, { spaceId, threadId: f.target.threadId, botId }));
    expect(await system.threadRead.count({ where: { threadId: f.target.threadId } })).toBe(0);
  });
  it.each([false, true])(
    "persists personal snooze in full and compact chat DTOs and clears it after wake (group: %s)",
    async (group) => {
      const f = await fixture(group);
      const until = new Date(Date.now() + 3_600_000).toISOString();
      await f.send();
      await setThreadSnooze(db.prisma, actor, f.target, until);
      const full = await as(async () =>
        group
          ? await createGroupRepos(db.prisma).listGroups(actor)
          : await createRepos(db.prisma).listBots(actor),
      );
      const compact = await as(async () =>
        group
          ? await createGroupRepos(db.prisma).listSpaceGroupsForSpaces([spaceId], actor.userId)
          : await createRepos(db.prisma).listSpaceBotsForSpaces([spaceId], actor.userId),
      );
      const id = f.target.kind === "bot" ? f.target.botId : f.target.groupId;
      expect(full.find((chat) => chat.id === id)).toMatchObject({
        snoozedUntil: until,
        unread: true,
      });
      expect(compact.find((chat) => chat.id === id)).toMatchObject({
        snoozedUntil: until,
        unread: true,
      });
      await markThreadRead(db.prisma, actor, f.target);
      expect(await f.state()).toMatchObject({ snoozedUntil: new Date(until), unread: false });
      await system.threadRead.update({
        where: { threadId_userId: { threadId: f.target.threadId, userId } },
        data: { snoozedUntil: new Date(0) },
      });
      await markThreadRead(db.prisma, actor, f.target);
      expect(await f.state()).toMatchObject({ snoozedUntil: null, unread: false });
      await setThreadSnooze(db.prisma, actor, f.target, until);
      await setThreadSnooze(db.prisma, actor, f.target, null);
      expect(await f.state()).toMatchObject({ snoozedUntil: null, unread: false });
    },
  );
  it("rejects foreign messages and other owners or Spaces without changing state", async () => {
    const f = await fixture();
    const other = await fixture();
    const message = await other.send();
    await f.send();
    const before = await f.state();
    for (const badActor of [
      { ...actor, userId: "foreign" },
      { ...actor, spaceId: "foreign" },
    ]) {
      expect(await markThreadRead(db.prisma, badActor, f.target)).toBeNull();
      await expect(
        markThreadUnreadFrom(db.prisma, badActor, f.target, message.id),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(
      markThreadUnreadFrom(db.prisma, actor, f.target, message.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await f.state()).toEqual(before);
  });
  it("serializes a read behind an uncommitted reply and leaves later replies unread", async () => {
    const f = await fixture();
    await f.send("user");
    await markThreadRead(db.prisma, actor, f.target);
    let release!: () => void;
    let locked!: () => void;
    const gateDeferred = deferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const readyDeferred = deferred<void>();
    locked = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const writer = as(() =>
      db.prisma.$transaction(async (tx) => {
        await createThreadMessageInTransaction(tx, {
          threadId: f.target.threadId,
          role: "bot",
          blocks: [{ kind: "text", text: "Concurrent reply" }],
        });
        locked();
        await gate;
      }),
    );
    await ready;
    const read = markThreadRead(db.prisma, actor, f.target);
    release();
    await writer;
    expect(await read).toBe(0);
    expect(await f.state()).toMatchObject({ unread: false, lastReadSeq: 1 });
    await f.send();
    expect(await f.state()).toMatchObject({ unread: true, lastReadSeq: 1, nextMessageSeq: 3 });
  });
  it("does not lose manual unread behind an uncommitted read in another session", async () => {
    const f = await fixture();
    await f.send();
    let release!: () => void;
    let locked!: () => void;
    const gateDeferred = deferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const readyDeferred = deferred<void>();
    locked = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const reader = as(() =>
      db.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM threads WHERE id = ${f.target.threadId} FOR UPDATE`;
        await tx.threadRead.update({
          where: { threadId_userId: { threadId: f.target.threadId, userId } },
          data: { unread: false, lastReadSeq: 0 },
        });
        locked();
        await gate;
      }),
    );
    await ready;
    let settled = false;
    const manual = setThreadUnreadState(db.prisma, actor, f.target, true).finally(() => {
      settled = true;
    });
    try {
      // Observe the real database lock instead of assuming a particular scheduler delay.
      await vi.waitFor(
        async () => {
          expect(settled).toBe(false);
          const result = await db.pool.query<{ waiting: boolean }>(
            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()) AS waiting",
            [`read-cursor-${suffix}`],
          );
          expect(result.rows[0]?.waiting).toBe(true);
        },
        { timeout: 1000, interval: 5 },
      );
      expect(settled).toBe(false);
    } finally {
      release();
      await reader;
      await manual;
    }
    expect(await f.state()).toMatchObject({ unread: true, lastReadSeq: 0 });
  });

  it("rejects a deleted message after a clear without resurrecting unread state", async () => {
    const f = await fixture();
    const message = await f.send();
    await as(() =>
      clearThread(db.prisma, {
        spaceId,
        threadId: f.target.threadId,
        botId: f.target.kind === "bot" ? f.target.botId : "unused",
      }),
    );
    await expect(
      markThreadUnreadFrom(db.prisma, actor, f.target, message.id),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await f.state()).toEqual({ nextMessageSeq: 1 });
  });
});
