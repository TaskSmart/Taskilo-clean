import type { RpcOutput } from "@rakazo/contracts";
import type { CoachPlan, CoachWorkout } from "./coach.js";
import { newCoachSet } from "./coach.js";

export type CoachExerciseRecord = RpcOutput<"coach/exerciseRecords">["exercises"][number];

/** The step a suggested load rises by once every planned repetition was reached at the last load. */
export const COACH_LOAD_STEP_KG = 2.5;

/**
 * Each exercise's heaviest completed set (the earliest when tied), its latest session, and the
 * load to try next: one step up when that session reached every planned repetition at one load
 * with reps still in reserve, else the heaviest load it completed. Warm-up sets do not count, and
 * exercises done without a load get no suggestion.
 */
export function coachExerciseRecords(
  workouts: { id: string; date: string; entry: CoachWorkout }[],
): CoachExerciseRecord[] {
  const records = new Map<string, CoachExerciseRecord>();
  const ordered = workouts
    .filter(({ entry }) => entry.status === "complete")
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const { id, date, entry } of ordered) {
    const byExercise = new Map<string, CoachWorkout["sets"]>();
    for (const set of entry.sets.filter((set) => !set.warmup))
      byExercise.set(set.exerciseId, [...(byExercise.get(set.exerciseId) ?? []), set]);
    for (const [exerciseId, sets] of byExercise) {
      const done = sets.filter((set) => set.done && set.reps > 0);
      if (!done.length) continue;
      const record = records.get(exerciseId) ?? {
        exerciseId,
        exerciseName: sets[0]!.exerciseName,
        best: null,
        last: { date, workoutId: id },
        nextKg: null,
      };
      for (const set of done) {
        const best = record.best;
        if (set.kg && (!best || set.kg > best.kg || (set.kg === best.kg && set.reps > best.reps)))
          record.best = { kg: set.kg, reps: set.reps, date, workoutId: id };
      }
      const loads = new Set(done.map((set) => set.kg ?? 0));
      const heaviest = Math.max(...loads);
      const reachedPlan = sets.every(
        (set) =>
          set.done &&
          set.plannedReps !== undefined &&
          set.reps >= set.plannedReps &&
          set.repsInReserve !== 0,
      );
      record.exerciseName = sets[0]!.exerciseName;
      record.last = { date, workoutId: id };
      record.nextKg =
        heaviest > 0
          ? reachedPlan && loads.size === 1
            ? heaviest + COACH_LOAD_STEP_KG
            : heaviest
          : null;
      records.set(exerciseId, record);
    }
  }
  return [...records.values()].sort((a, b) => a.exerciseName.localeCompare(b.exerciseName));
}

/** A plan day as a workout to start, with each set's load prefilled from the suggestion. */
export function startCoachWorkout(
  day: CoachPlan["days"][number],
  records: readonly CoachExerciseRecord[] = [],
): CoachWorkout {
  const nextKg = new Map(records.map((record) => [record.exerciseId, record.nextKg]));
  return {
    kind: "workout",
    name: day.name,
    status: "in_progress",
    sets: day.exercises.flatMap(({ exerciseId, exerciseName, sets, reps, restSeconds }) =>
      Array.from({ length: sets }, () => ({
        ...newCoachSet(exerciseId, exerciseName),
        kg: nextKg.get(exerciseId) ?? null,
        plannedReps: reps,
        restSeconds,
      })),
    ),
  };
}
