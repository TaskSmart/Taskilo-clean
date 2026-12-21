import type { Actor } from "@rakazo/contracts";
import type { CoachWorkout } from "@rakazo/core";
import { coachWorkoutTrends } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listCoachEntries } from "./records.js";

/** How many of the latest workouts the trends read. */
const TREND_WORKOUTS = 120;

export async function readCoachWorkoutTrends(prisma: PrismaClient, actor: Actor, botId: string) {
  const workouts: { id: string; date: string; entry: CoachWorkout }[] = [];
  let cursor: string | undefined;
  do {
    const page = await listCoachEntries(prisma, actor, { botId, kind: "workout", cursor });
    for (const { id, date, entry } of page.entries)
      if (entry.kind === "workout") workouts.push({ id, date, entry });
    cursor = page.cursor ?? undefined;
  } while (cursor && workouts.length < TREND_WORKOUTS);
  return coachWorkoutTrends(workouts);
}
