import { createHash } from "node:crypto";
import type { CoachPayload } from "@rakazo/contracts";

/** A set a phone added offline by name; the server gives it the catalog's id at save time. */
const NAMED_EXERCISE = "name:";

/** The catalog exercise with this name, or a stable id derived from the name. */
export async function coachExerciseId() {
  const { findCoachExerciseId } = await import("./catalog.js");
  return (name: string) =>
    findCoachExerciseId(name) ??
    `plan:${createHash("sha256").update(name.toLowerCase()).digest("hex")}`;
}

/** Gives sets named offline the same exercise id a catalog or imported exercise of that name has. */
export async function withNamedExercisesResolved(entry: CoachPayload): Promise<CoachPayload> {
  if (entry.kind !== "workout" || !entry.sets.some(named)) return entry;
  const exerciseId = await coachExerciseId();
  return {
    ...entry,
    sets: entry.sets.map((set) =>
      named(set) ? { ...set, exerciseId: exerciseId(set.exerciseName) } : set,
    ),
  };
}

function named(set: { exerciseId: string }) {
  return set.exerciseId.startsWith(NAMED_EXERCISE);
}
