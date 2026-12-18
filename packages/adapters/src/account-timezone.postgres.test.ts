import { randomUUID } from "node:crypto";
import type { JobPublisher } from "@rakazo/adapter-kit";
import { ONCE_ROUTINE_CRON } from "@rakazo/core";
import { deferred as createDeferred } from "@rakazo/core/test-async";
import { createDb, sharedAccountTimezone } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { changeUserTimezone } from "./account-timezone.js";

const url = process.env.TASKILO_TIMEZONE_TEST_DATABASE_URL;
if (url) {
  const parsed = new URL(url);
  if (
    !["localhost", "127.0.0.1"].includes(parsed.hostname) ||
    !parsed.pathname.startsWith("/taskilo_timezone_")
  )
    throw new Error("Requires a disposable local taskilo_timezone_* database");
}
describe.skipIf(!url)("account timezone PostgreSQL acceptance", () => {
  const db = url
    ? createDb(url, { poolMax: 4, applicationName: "taskilo-timezone-acceptance" })
    : null;
  const prefix = `timezone-${randomUUID()}`,
    userId = `${prefix}-user`,
    otherId = `${prefix}-other`,
    orgId = `${prefix}-org`,
    spaceId = `${prefix}-space`,
    botId = `${prefix}-bot`;
  const enqueue = vi.fn(async () => undefined);
  const deps = () => ({ prisma: db!.prisma, jobs: { enqueue } as unknown as JobPublisher });
  const instant = new Date("2035-01-01T09:00:00Z");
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
  const data = (id: string) => ({
    id: `${prefix}-${id}`,
    name: id,
    prompt: "Acceptance",
    spaceId,
    botId,
    userId,
    timezone: "UTC",
    crons: ["0 9 * * *"],
    active: true,
    nextRunAt: instant,
  });
  it("moves following routines while retaining another zone, another owner and one-shot instants", async () => {
    const p = db!.prisma;
    await p.routine.createMany({
      data: [
        data("following"),
        { ...data("pinned"), timezone: "Asia/Tokyo" },
        { ...data("other"), userId: otherId },
        { ...data("once"), crons: [ONCE_ROUTINE_CRON] },
      ],
    });
    await changeUserTimezone(deps(), userId, "Europe/Berlin");
    const rows = await p.routine.findMany({ where: { id: { startsWith: prefix } } });
    const get = (suffix: string) => rows.find((row) => row.id === `${prefix}-${suffix}`)!;
    expect(get("following").timezone).toBe("Europe/Berlin");
    expect(get("following").nextRunAt?.getTime()).not.toBe(instant.getTime());
    expect(get("once").nextRunAt).toEqual(instant);
    expect(get("pinned").timezone).toBe("Asia/Tokyo");
    expect(get("other").timezone).toBe("UTC");
  });
  it("keeps a deferred local first occurrence across account timezone changes", async () => {
    const p = db!.prisma;
    await p.user.update({ where: { id: userId }, data: { timezone: "UTC" } });
    const row = await p.routine.create({ data: data("deferred") });
    await changeUserTimezone(deps(), userId, "Asia/Tokyo");
    expect(await p.routine.findUnique({ where: { id: row.id } })).toMatchObject({
      timezone: "Asia/Tokyo",
      nextRunAt: new Date("2035-01-01T00:00:00Z"),
    });
  });
  it("moves a creator that committed after taking the old account zone", async () => {
    const p = db!.prisma;
    await p.user.update({ where: { id: userId }, data: { timezone: "UTC" } });
    let release!: () => void, locked!: () => void;
    const gateDeferred = createDeferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const readyDeferred = createDeferred<void>();
    locked = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const creating = p.$transaction(async (tx) => {
      const timezone = await sharedAccountTimezone(tx, userId);
      locked();
      await gate;
      return tx.routine.create({ data: { ...data("concurrent"), timezone } });
    });
    await ready;
    const changing = changeUserTimezone(deps(), userId, "America/New_York");
    release();
    await Promise.all([creating, changing]);
    expect(
      (await p.routine.findUniqueOrThrow({ where: { id: `${prefix}-concurrent` } })).timezone,
    ).toBe("America/New_York");
  });
  it("a creator after the move reads the committed zone under its lock", async () => {
    await changeUserTimezone(deps(), userId, "Asia/Tokyo");
    const timezone = await db!.prisma.$transaction((tx) => sharedAccountTimezone(tx, userId));
    expect(timezone).toBe("Asia/Tokyo");
  });
  it("first device adoption cannot overwrite a manual choice", async () => {
    const result = await db!.prisma.user.updateMany({
      where: { id: userId, timezone: null },
      data: { timezone: "UTC" },
    });
    expect(result.count).toBe(0);
    expect((await db!.prisma.user.findUniqueOrThrow({ where: { id: userId } })).timezone).toBe(
      "Asia/Tokyo",
    );
  });
});
