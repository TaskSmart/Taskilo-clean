import type { CoachWorkout } from "./coach.js";
import { newCoachSet } from "./coach.js";
import type { CoachExerciseRecord } from "./exercise-records.js";
import { COACH_LOAD_STEP_KG } from "./exercise-records.js";

/** A move in a guided warm-up or cool-down; clients name it in the reader's language. */
export type CoachGuidedMove =
  | "easy_cardio"
  | "leg_swings"
  | "arm_circles"
  | "hip_openers"
  | "bodyweight_squats"
  | "easy_walk"
  | "hamstring_stretch"
  | "quad_stretch"
  | "chest_stretch"
  | "childs_pose";

export type CoachGuidedStep = { move: CoachGuidedMove; seconds: number };

export const COACH_WARMUP_STEPS: readonly CoachGuidedStep[] = [
  { move: "easy_cardio", seconds: 180 },
  { move: "leg_swings", seconds: 45 },
  { move: "arm_circles", seconds: 45 },
  { move: "hip_openers", seconds: 45 },
  { move: "bodyweight_squats", seconds: 45 },
];

export const COACH_COOLDOWN_STEPS: readonly CoachGuidedStep[] = [
  { move: "easy_walk", seconds: 120 },
  { move: "hamstring_stretch", seconds: 45 },
  { move: "quad_stretch", seconds: 45 },
  { move: "chest_stretch", seconds: 45 },
  { move: "childs_pose", seconds: 60 },
];

/** Where a guided sequence stands after `elapsedSeconds` of it: the step, its time left, or done. */
export function coachGuidedProgress(steps: readonly CoachGuidedStep[], elapsedSeconds: number) {
  let start = 0;
  for (const [index, step] of steps.entries()) {
    const end = start + step.seconds;
    if (elapsedSeconds < end)
      return { index, remaining: Math.ceil(end - Math.max(0, elapsedSeconds)), finished: false };
    start = end;
  }
  return { index: steps.length, remaining: 0, finished: true };
}

/** The seconds the guided sequence will have run once the current step is skipped. */
export function coachGuidedSkip(steps: readonly CoachGuidedStep[], elapsedSeconds: number) {
  const { index } = coachGuidedProgress(steps, elapsedSeconds);
  return steps.slice(0, index + 1).reduce((sum, step) => sum + step.seconds, 0);
}

/** Lighter sets before each loaded exercise: a share of its working load for a number of reps. */
export const COACH_WARMUP_RAMP = [
  { share: 0.5, reps: 8 },
  { share: 0.7, reps: 5 },
  { share: 0.85, reps: 3 },
] as const;

/**
 * The workout with warm-up sets ramping up to each loaded exercise's heaviest planned load, placed
 * before its first set. Exercises without a load, or that already have warm-up sets, are left alone.
 */
export function coachWarmupSets(workout: CoachWorkout): CoachWorkout {
  const sets: CoachWorkout["sets"] = [];
  const seen = new Set<string>();
  for (const set of workout.sets) {
    if (!seen.has(set.exerciseId)) {
      seen.add(set.exerciseId);
      const own = workout.sets.filter(({ exerciseId }) => exerciseId === set.exerciseId);
      const working = Math.max(
        0,
        ...own.filter((item) => !item.warmup).map((item) => item.kg ?? 0),
      );
      if (working > 0 && !own.some((item) => item.warmup)) {
        const loads = new Set<number>();
        for (const { share, reps } of COACH_WARMUP_RAMP) {
          const kg = Math.floor((working * share) / COACH_LOAD_STEP_KG) * COACH_LOAD_STEP_KG;
          if (kg <= 0 || kg >= working || loads.has(kg)) continue;
          loads.add(kg);
          sets.push({
            ...newCoachSet(set.exerciseId, set.exerciseName),
            kg,
            plannedReps: reps,
            warmup: true,
          });
        }
      }
    }
    sets.push(set);
  }
  return { ...workout, sets };
}

/** A duration as minutes and seconds, m:ss. */
export function coachDuration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** How far one tap moves a running rest timer, in seconds. */
export const COACH_REST_STEP_SECONDS = 15;

/** A running rest moved by some seconds; nothing when it would already be over. */
export function coachAdjustRest(restUntil: number, now: number, seconds: number) {
  const until = Math.max(restUntil, now) + seconds * 1000;
  return until > now ? until : undefined;
}

/** Whether a completed working set beats the exercise's record from earlier workouts. */
export function coachSetBeatsRecord(
  set: CoachWorkout["sets"][number],
  record: CoachExerciseRecord | undefined,
) {
  if (!set.done || set.warmup || !set.kg || set.reps < 1) return false;
  const best = record?.best;
  return !best || set.kg > best.kg || (set.kg === best.kg && set.reps > best.reps);
}

/** The suggested load for an exercise, when a working set still to do has another load. */
export function coachLoadSuggestion(
  workout: CoachWorkout,
  record: CoachExerciseRecord | undefined,
) {
  const kg = record?.nextKg;
  if (!kg) return null;
  const open = workout.sets.some(
    (set) => set.exerciseId === record.exerciseId && !set.done && !set.warmup && set.kg !== kg,
  );
  return open ? kg : null;
}

/** The workout with the load set on each working set of the exercise still to do. */
export function coachApplyLoad(
  workout: CoachWorkout,
  exerciseId: string,
  kg: number,
): CoachWorkout {
  return {
    ...workout,
    sets: workout.sets.map((set) =>
      set.exerciseId === exerciseId && !set.done && !set.warmup ? { ...set, kg } : set,
    ),
  };
}

/** Whether every word of a search appears somewhere in an exercise's fields, ignoring case. */
export function coachExerciseMatches(
  fields: readonly (string | null | undefined)[],
  query: string,
) {
  const text = fields.filter(Boolean).join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => text.includes(term));
}
