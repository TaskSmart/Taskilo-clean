import { randomUUID } from "node:crypto";
import { createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createScheduleFromTool, updateScheduleFromTool } from "./tools/schedule-tools.js";

const url = process.env.TASKILO_TIMEZONE_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (
    !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
    !parsed.pathname.startsWith("/taskilo_timezone_")
  )
    throw new Error("Requires a disposable local taskilo_timezone_* database");
}
describe.skipIf(!url)("schedule updates PostgreSQL acceptance", () => {
  const db = url
    ? createDb(url, { poolMax: 4, applicationName: "taskilo-schedule-acceptance" })
    : null;
  const prefix = `schedule-${randomUUID()}`,
    userId = `${prefix}-user`,
    otherId = `${prefix}-other`,
    orgId = `${prefix}-org`,
    spaceId = `${prefix}-space`,
    botId = `${prefix}-bot`,
    threadId = `${prefix}-thread`;
  const enqueue = vi.fn(async () => undefined);
  const input = () => ({ spaceId, botId, userId, threadId, schedule: {} });
  const deps = () =>
    ({
      prisma: db!.prisma,
      jobs: { enqueue, cancel: vi.fn() },
      events: { append: vi.fn() },
    }) as unknown as Parameters<typeof updateScheduleFromTool>[0];
  beforeAll(async () => {
    const p = db!.prisma;
    await p.user.createMany({
      data: [userId, otherId].map((id) => ({
        id,
        name: "Acceptance",
        email: `${id}@example.test`,
        timezone: "UTC",
      })),
    });
    await p.organization.create({
      data: { id: orgId, name: "Acceptance", slug: orgId, createdAt: new Date() },
    });
    await p.space.create({ data: { id: spaceId, organizationId: orgId, name: "Acceptance" } });
    await p.bot.create({ data: { id: botId, userId, spaceId, name: "Acceptance", color: "blue" } });
    await p.thread.create({ data: { id: threadId, userId, spaceId, botId } });
  });
  afterAll(async () => {
    if (!db) return;
    try {
      await db.prisma.organization.deleteMany({ where: { id: orgId } });
      await db.prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
  async function routine(suffix: string) {
    return db!.prisma.routine.create({
      data: {
        id: `${prefix}-${suffix}`,
        spaceId,
        botId,
        userId,
        name: "Morning",
        prompt: "Check releases",
        crons: ["0 9 * * *"],
        timezone: "UTC",
        active: true,
        nextRunAt: new Date("2035-01-05T09:00:00Z"),
      },
    });
  }
  function afterRead(action: () => Promise<unknown>) {
    const base = deps();
    return {
      ...base,
      prisma: new Proxy(db!.prisma, {
        get(target, key) {
          if (key !== "routine") return Reflect.get(target, key);
          return new Proxy(target.routine, {
            get(model, method) {
              if (method !== "findFirst") return Reflect.get(model, method);
              return async (args: Parameters<typeof model.findFirst>[0]) => {
                const row = await model.findFirst(args);
                await action();
                return row;
              };
            },
          });
        },
      }),
    };
  }
  it("persists deferred creation with the account timezone", async () => {
    const result = await createScheduleFromTool(deps(), {
      ...input(),
      name: "Deferred",
      prompt: "Check releases",
      schedule: { cron: "0 9 * * *", startAt: "2035-01-05T09:00" },
    });
    expect(result).toMatchObject({ ok: true, nextRunAt: "2035-01-05T09:00:00.000Z" });
    if (!("routineId" in result)) throw new Error("Creation failed");
    expect(await db!.prisma.routine.findUnique({ where: { id: result.routineId } })).toMatchObject({
      timezone: "UTC",
      nextRunAt: new Date("2035-01-05T09:00Z"),
    });
  });
  it("preserves a worker advance during a name edit", async () => {
    const row = await routine("metadata"),
      advanced = new Date("2035-01-06T09:00Z");
    const d = afterRead(() =>
      db!.prisma.routine.update({ where: { id: row.id }, data: { nextRunAt: advanced } }),
    );
    expect(
      await updateScheduleFromTool(d, { ...input(), routineId: row.id, name: "Renamed" }),
    ).toMatchObject({ ok: true });
    expect(await db!.prisma.routine.findUnique({ where: { id: row.id } })).toMatchObject({
      name: "Renamed",
      nextRunAt: advanced,
    });
  });
  it("rejects timing changes after a worker advance", async () => {
    const row = await routine("timing"),
      advanced = new Date("2035-01-06T09:00Z");
    const d = afterRead(() =>
      db!.prisma.routine.update({ where: { id: row.id }, data: { nextRunAt: advanced } }),
    );
    expect(
      await updateScheduleFromTool(d, {
        ...input(),
        routineId: row.id,
        schedule: { cron: "0 10 * * *" },
      }),
    ).toMatchObject({ error: expect.stringContaining("changed while saving") });
    expect(await db!.prisma.routine.findUnique({ where: { id: row.id } })).toMatchObject({
      crons: ["0 9 * * *"],
      nextRunAt: advanced,
    });
  });
  it("pins ownership in the actual read and write predicates", async () => {
    const row = await routine("ownership");
    expect(
      await updateScheduleFromTool(deps(), {
        ...input(),
        routineId: row.id,
        userId: otherId,
        name: "Other user",
      }),
    ).toMatchObject({ error: "Schedule not found." });
    const d = afterRead(() =>
      db!.prisma.routine.update({ where: { id: row.id }, data: { userId: otherId } }),
    );
    expect(
      await updateScheduleFromTool(d, { ...input(), routineId: row.id, name: "Old user" }),
    ).toMatchObject({ error: "Schedule not found." });
    expect(await db!.prisma.routine.findUnique({ where: { id: row.id } })).toMatchObject({
      name: "Morning",
      userId: otherId,
    });
  });
});
