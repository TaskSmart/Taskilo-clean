import type { CoachEntry } from "@rakazo/contracts";
import type { CoachWorkout } from "./coach.js";
import { setCoachWorkoutCompletion } from "./coach.js";

type SetEntry = CoachWorkout["sets"][number];

export function coachSetAmount(set: SetEntry) {
  return set.seconds ?? set.plannedSeconds ?? (set.reps || set.plannedReps);
}

/** Keep circuits in performance order, even when a movement occurs again later. */
export function coachExerciseBlocks(workout: CoachWorkout) {
  const blocks: {
    start: number;
    name: string;
    id: string;
    sets: SetEntry[];
    completed: number;
    ready: boolean;
  }[] = [];
  for (const [index, set] of workout.sets.entries()) {
    let block = blocks.at(-1);
    if (!block || block.id !== set.exerciseId) {
      block = {
        start: index,
        name: set.exerciseName,
        id: set.exerciseId,
        sets: [],
        completed: 0,
        ready: true,
      };
      blocks.push(block);
    }
    block.sets.push(set);
    if (set.done) block.completed++;
    if (!coachSetAmount(set)) block.ready = false;
  }
  return blocks;
}

/** Only an explicit check accepts a target. Never replace actual performance with a target. */
export function checkCoachSets(
  workout: CoachWorkout,
  start: number,
  count: number,
  done: boolean,
  now: number,
) {
  const part = workout.sets.slice(start, start + count);
  if (
    start < 0 ||
    count < 1 ||
    part.length !== count ||
    (done && part.some((set) => !coachSetAmount(set)))
  )
    return workout;
  const sets = workout.sets.slice();
  for (const [i, set] of part.entries()) {
    sets[start + i] = !done
      ? { ...set, done: false }
      : set.plannedSeconds || set.seconds
        ? { ...set, seconds: set.seconds ?? set.plannedSeconds, done: true }
        : { ...set, reps: set.reps || set.plannedReps || 0, done: true };
  }
  const next = { ...workout, sets, restUntil: undefined };
  if (!done || sets.every((set) => set.done)) return next;
  return setCoachWorkoutCompletion(next, start + count - 1, true, now);
}

// Adult Compendium, Conditioning Exercise 02054, 02056, 02035 and 02050.
// Subtract the resting MET for active (rather than gross) energy.
const met = { strength: 3.5, bodyweight: 3, circuit: 5, vigorous: 6 };
export function coachStrengthKcal({
  minutes,
  bodyWeightKg,
  activity = "strength",
  sets,
}: CoachWorkout) {
  if (
    !minutes ||
    minutes <= 0 ||
    minutes > 1440 ||
    !bodyWeightKg ||
    bodyWeightKg <= 0 ||
    bodyWeightKg > 1000 ||
    !sets.some((set) => set.done)
  )
    return null;
  return Math.round(((met[activity] - 1) * minutes * bodyWeightKg) / 60);
}

export function coachCheckInWeight(entries: CoachEntry[] | undefined, date: string) {
  for (const record of entries ?? []) {
    if (record.date <= date && record.entry.kind === "check_in" && record.entry.weightKg)
      return record.entry.weightKg;
  }
  return undefined;
}
export type CoachExerciseBlock = ReturnType<typeof coachExerciseBlocks>[number];
export function coachPrescription(block: CoachExerciseBlock) {
  const amounts = block.sets.map((set) => {
    const amount = coachSetAmount(set);
    if (!amount) return "–";
    return set.seconds || set.plannedSeconds ? `${String(amount)} s` : String(amount);
  });
  return amounts.every((value) => value === amounts[0])
    ? `${amounts.length} × ${amounts[0]}`
    : amounts.join(", ");
}
