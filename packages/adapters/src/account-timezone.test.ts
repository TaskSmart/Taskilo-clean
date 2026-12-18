import { ONCE_ROUTINE_CRON } from "@rakazo/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeUserTimezone } from "./account-timezone.js";

function fixture(previous: string | null = "UTC") {
  const nextRunAt = new Date("2030-01-01T09:00:00Z");
  const rows = [
    { id: "repeat", crons: ["0 9 * * *"], active: true, nextRunAt },
    { id: "once", crons: [ONCE_ROUTINE_CRON], active: true, nextRunAt },
    { id: "paused", crons: ["0 9 * * *"], active: false, nextRunAt: null },
  ];
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue(rows.map(({ id }) => ({ id }))),
    user: {
      findUniqueOrThrow: vi.fn(async () => ({ timezone: previous })),
      update: vi.fn(async () => undefined),
    },
    routine: { findMany: vi.fn(async () => rows), update: vi.fn(async () => undefined) },
  };
  const prisma = {
    $transaction: vi.fn(async (work: (client: typeof tx) => Promise<void>) => work(tx)),
  };
  const jobs = { enqueue: vi.fn(async () => undefined) };
  return {
    tx,
    jobs,
    deps: { prisma, jobs } as unknown as Parameters<typeof changeUserTimezone>[0],
    nextRunAt,
  };
}
afterEach(() => vi.useRealTimers());
describe("account timezone changes", () => {
  it("moves only matching account-owned zones across Spaces and keeps absolute one-shots", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2029-12-31T12:00:00Z"));
    const f = fixture();
    await changeUserTimezone(f.deps, "owner", "Europe/Berlin", { avatarStyle: "robot" });
    expect(f.tx.user.update).toHaveBeenCalledWith({
      where: { id: "owner" },
      data: { timezone: "Europe/Berlin", avatarStyle: "robot" },
    });
    expect(f.tx.routine.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["repeat", "once", "paused"] }, userId: "owner", timezone: "UTC" },
    });
    expect(f.tx.routine.update).toHaveBeenCalledWith({
      where: { id: "repeat" },
      data: { timezone: "Europe/Berlin", nextRunAt: new Date("2030-01-01T08:00:00Z") },
    });
    expect(f.tx.routine.update).toHaveBeenCalledWith({
      where: { id: "once" },
      data: { timezone: "Europe/Berlin", nextRunAt: f.nextRunAt },
    });
    expect(f.tx.routine.update).toHaveBeenCalledWith({
      where: { id: "paused" },
      data: { timezone: "Europe/Berlin", nextRunAt: null },
    });
    expect(f.jobs.enqueue).toHaveBeenCalledTimes(1);
    expect(f.jobs.enqueue.mock.invocationCallOrder[0]).toBeGreaterThan(
      f.tx.routine.update.mock.invocationCallOrder.at(-1)!,
    );
    expect(f.tx.$queryRaw.mock.calls[0]![0]).toEqual(
      expect.arrayContaining([expect.stringContaining("FOR NO KEY UPDATE")]),
    );
  });
  it.each([
    [null, "Europe/Berlin"],
    ["UTC", null],
    ["UTC", "UTC"],
  ])("does not reinterpret schedules when changing %s to %s", async (previous, zone) => {
    const f = fixture(previous);
    await changeUserTimezone(f.deps, "owner", zone);
    expect(f.tx.routine.findMany).not.toHaveBeenCalled();
    expect(f.jobs.enqueue).not.toHaveBeenCalled();
  });
  it("rejects invalid zones before changing the account", async () => {
    const f = fixture();
    await expect(changeUserTimezone(f.deps, "owner", "+03:00")).rejects.toThrow();
    expect(f.deps.prisma.$transaction).not.toHaveBeenCalled();
  });
  it("keeps a successful save when a wakeup enqueue fails", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2029-12-31T12:00:00Z"));
    const f = fixture();
    f.jobs.enqueue.mockRejectedValueOnce(new Error("fake queue unavailable"));
    await expect(changeUserTimezone(f.deps, "owner", "Europe/Berlin")).resolves.toBeUndefined();
    expect(f.tx.user.update).toHaveBeenCalled();
  });
});
