import type { JobPublisher } from "@rakazo/adapter-kit";
import { routineWakeupJob } from "@rakazo/adapter-kit";
import { TimeZoneSchema } from "@rakazo/contracts";
import { isOneShotRoutineCrons, nextCronDateAcross, wallClock, zonedDateTime } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

/** Move following routines, including those in other Spaces, with the account. */
export async function changeUserTimezone(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  userId: string,
  timezone: string | null,
  other: { avatarStyle?: string } = {},
): Promise<void> {
  if (timezone !== null) TimeZoneSchema.parse(timezone);
  const woken: { id: string; nextRunAt: Date }[] = [];
  await deps.prisma.$transaction(async (tx) => {
    // Serializes saves against creators' SHARE locks without blocking user FK checks.
    await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${userId} FOR NO KEY UPDATE`;
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { timezone: true },
    });
    await tx.user.update({ where: { id: userId }, data: { timezone, ...other } });
    // First adoption and clearing do not reinterpret existing schedules.
    if (!timezone || !user.timezone || user.timezone === timezone) return;
    const locked = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM routines WHERE "userId" = ${userId} AND timezone = ${user.timezone} ORDER BY id FOR UPDATE`;
    const routines = await tx.routine.findMany({
      where: { id: { in: locked.map((row) => row.id) }, userId, timezone: user.timezone },
    });
    for (const routine of routines) {
      // One-shots and paused schedules retain their absolute pending instant.
      const now = new Date();
      const carried =
        routine.nextRunAt && routine.nextRunAt > now
          ? zonedDateTime(wallClock(routine.nextRunAt, routine.timezone), timezone)
          : null;
      const from = carried && carried > now ? new Date(carried.getTime() - 1) : now;
      const nextRunAt =
        routine.active &&
        !routine.watch &&
        !isOneShotRoutineCrons(routine.crons) &&
        routine.crons.length
          ? (nextCronDateAcross(routine.crons, from, timezone) ?? routine.nextRunAt)
          : routine.nextRunAt;
      await tx.routine.update({ where: { id: routine.id }, data: { timezone, nextRunAt } });
      if (routine.active && nextRunAt && nextRunAt.getTime() !== routine.nextRunAt?.getTime())
        woken.push({ id: routine.id, nextRunAt });
    }
  });
  // Reconciliation repairs a missed wake; an enqueue failure cannot undo a committed save.
  for (const row of woken)
    await deps.jobs
      .enqueue(routineWakeupJob(row.id, row.nextRunAt))
      .catch((error: unknown) => getLogger().error("timezone move wakeup enqueue", error));
}
