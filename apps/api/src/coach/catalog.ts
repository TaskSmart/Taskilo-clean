import type { CoachCatalogExercise } from "@rakazo/contracts";
import { coachExerciseMatches } from "@rakazo/core";
import raw from "./exercises.json" with { type: "json" };

const catalog: readonly CoachCatalogExercise[] = raw;
const exercisesByName = new Map(catalog.map(({ id, name }) => [name.toLowerCase(), id]));
const equipmentOptions = [...new Set(catalog.map(({ equipment }) => equipment))].sort();

export function findCoachExerciseId(name: string) {
  return exercisesByName.get(name.toLowerCase());
}

export function findExercises(query: string, offset: number, equipment?: string) {
  const rows = catalog.filter(
    (exercise) =>
      (!equipment || exercise.equipment === equipment) &&
      coachExerciseMatches(
        [exercise.name, exercise.equipment, exercise.target, exercise.bodyPart],
        query,
      ),
  );
  const next = offset + 30;
  return {
    exercises: rows.slice(offset, next),
    nextOffset: rows.length > next ? next : null,
    equipmentOptions,
  };
}
