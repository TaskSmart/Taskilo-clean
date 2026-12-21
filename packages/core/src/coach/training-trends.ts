import type { CoachWorkoutTrends } from "@rakazo/contracts";
import type { CoachWorkout } from "./coach.js";
import { coachWorkoutVolume } from "./coach.js";

/** How many of the latest completed workouts a trend shows. */
export const COACH_TREND_SESSIONS = 12;

/**
 * Completed workouts as trends, oldest first: each workout's volume, and each exercise's heaviest
 * completed working load per workout. Warm-up sets and sets without a load are left out.
 */
export function coachWorkoutTrends(
  workouts: readonly { id: string; date: string; entry: CoachWorkout }[],
  sessions = COACH_TREND_SESSIONS,
): CoachWorkoutTrends {
  const complete = workouts
    .filter(({ entry }) => entry.status === "complete")
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const exercises = new Map<string, CoachWorkoutTrends["exercises"][number]>();
  for (const { id, date, entry } of complete) {
    const heaviest = new Map<string, { name: string; kg: number }>();
    for (const set of entry.sets) {
      if (!set.done || set.warmup || !set.kg) continue;
      const best = heaviest.get(set.exerciseId);
      if (!best || set.kg > best.kg)
        heaviest.set(set.exerciseId, { name: set.exerciseName, kg: set.kg });
    }
    for (const [exerciseId, { name, kg }] of heaviest) {
      const exercise = exercises.get(exerciseId) ?? { exerciseId, exerciseName: name, points: [] };
      exercise.exerciseName = name;
      exercise.points.push({ workoutId: id, date, kg });
      exercises.set(exerciseId, exercise);
    }
  }
  return {
    sessions: complete
      .slice(-sessions)
      .map(({ id, date, entry }) => ({ workoutId: id, date, volume: coachWorkoutVolume(entry) })),
    exercises: [...exercises.values()]
      .map((exercise) => ({ ...exercise, points: exercise.points.slice(-sessions) }))
      .sort((a, b) => a.exerciseName.localeCompare(b.exerciseName)),
  };
}
