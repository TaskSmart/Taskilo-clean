import { routineWakeupJob } from "@rakazo/adapter-kit";
import { RoutineHandler } from "@rakazo/contracts";
import { isOneShotRoutineCrons, nextRoutineRunDateAcross } from "@rakazo/core";
import type { Routine } from "@rakazo/db";
import { loadSpaceContentKeys, spaceTakesWork } from "@rakazo/db";
import { deliverCoachCheckIn } from "../coach/coach-reminders.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { routineTimerNonce } from "./routine-coalescing.js";
import { runBeforeEnd } from "./routine-end.js";

/**
 * Runs a built-in check where its routine would start a model run. The occurrence is claimed and
 * recorded as a finished run in one transaction with what it posts, so a retry after a failure
 * repeats the whole check and a replayed wakeup finds the occurrence already taken. A check that
 * stays quiet still leaves its run in the routine's history.
 */
export async function runBuiltInRoutine(
  deps: Pick<ExecutorDeps, "prisma" | "jobs" | "events">,
  routine: Routine,
  threadId: string,
  scheduledAt: Date,
  scheduledFor: string,
) {
  const next = isOneShotRoutineCrons(routine.crons)
    ? null
    : nextRoutineRunDateAcross(routine.crons, scheduledAt, new Date(), routine.timezone);
  const nextRunAt = runBeforeEnd(next, routine.endsAt);
  const handler = RoutineHandler.safeParse(routine.handler);
  await loadSpaceContentKeys(deps.prisma, routine.spaceId);
  const outcome = await deps.prisma.$transaction(async (tx) => {
    if (!(await spaceTakesWork(tx, routine.spaceId))) return null;
    // The chat first, before this run's rows reference it: two checks due the same minute post
    // to one chat, and each must wait its turn rather than both hold it and ask for more.
    await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    const claimed = await tx.routine.updateMany({
      where: {
        id: routine.id,
        userId: routine.userId,
        handler: routine.handler,
        active: true,
        nextRunAt: scheduledAt,
        // The next time was worked out from these; an edit to any of them moves the claim along.
        crons: { equals: routine.crons },
        timezone: routine.timezone,
        endsAt: routine.endsAt,
        bot: { archivedAt: null },
      },
      data: { lastRunAt: new Date(), nextRunAt, ...(nextRunAt ? {} : { active: false }) },
    });
    if (claimed.count !== 1) return null;
    // Queued with the claim, so the next occurrence survives a crash right after this commits.
    if (nextRunAt) await deps.jobs.enqueueIn(tx, routineWakeupJob(routine.id, nextRunAt));
    const clientNonce = routineTimerNonce(routine.id, scheduledFor);
    const fired = await tx.run.findUnique({
      where: { spaceId_clientNonce: { spaceId: routine.spaceId, clientNonce } },
      select: { id: true },
    });
    if (fired) return { event: null };
    const now = new Date();
    const owner = { spaceId: routine.spaceId, userId: routine.userId };
    const task = await tx.task.create({
      data: {
        ...owner,
        botId: routine.botId,
        threadId,
        prompt: routine.prompt,
        status: "completed",
      },
    });
    const run = await tx.run.create({
      data: {
        ...owner,
        botId: routine.botId,
        threadId,
        taskId: task.id,
        status: "completed",
        trigger: "routine",
        routineId: routine.id,
        clientNonce,
        startedAt: now,
        completedAt: now,
      },
    });
    if (!handler.success) return { event: null };
    const event = await deliverCoachCheckIn(tx, {
      owner,
      botId: routine.botId,
      threadId,
      runId: run.id,
      check:
        handler.data === "coach.shopping"
          ? "shopping"
          : handler.data === "coach.weekly"
            ? "weekly"
            : "food",
      timezone: routine.timezone,
      scheduledAt,
      now,
    });
    return { event };
  });
  if (!outcome) return;
  if (outcome.event) await deps.events.notify(outcome.event.threadId, outcome.event.seq);
}
