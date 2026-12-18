import { describe, expect, it } from "vitest";
import type { CoachWorkout } from "./coach.js";
import { newCoachSet } from "./coach.js";
import type { CoachExerciseRecord } from "./exercise-records.js";
import {
  COACH_WARMUP_STEPS,
  coachAdjustRest,
  coachApplyLoad,
  coachExerciseMatches,
  coachGuidedProgress,
  coachGuidedSkip,
  coachLoadSuggestion,
  coachSetBeatsRecord,
  coachWarmupSets,
} from "./training-guided.js";

const set = (
  exerciseId: string,
  kg: number | null,
  extra: Partial<CoachWorkout["sets"][number]> = {},
) => ({
  ...newCoachSet(exerciseId, exerciseId),
  kg,
  ...extra,
});
const workout = (sets: CoachWorkout["sets"]): CoachWorkout => ({
  kind: "workout",
  name: "Day",
  status: "in_progress",
  sets,
});

describe("Coach guided sessions", () => {
  it("walks through the steps and finishes after the last one", () => {
    expect(coachGuidedProgress(COACH_WARMUP_STEPS, 0)).toEqual({
      index: 0,
      remaining: 180,
      finished: false,
    });
    expect(coachGuidedProgress(COACH_WARMUP_STEPS, 200)).toEqual({
      index: 1,
      remaining: 25,
      finished: false,
    });
    expect(coachGuidedProgress(COACH_WARMUP_STEPS, 360)).toEqual({
      index: 5,
      remaining: 0,
      finished: true,
    });
  });

  it("skips to the start of the next step", () => {
    expect(coachGuidedSkip(COACH_WARMUP_STEPS, 10)).toBe(180);
    expect(
      coachGuidedProgress(COACH_WARMUP_STEPS, coachGuidedSkip(COACH_WARMUP_STEPS, 10)).index,
    ).toBe(1);
  });
});

describe("Coach warm-up sets", () => {
  it("ramps up to each loaded exercise's heaviest set, before its first set", () => {
    const ramped = coachWarmupSets(
      workout([set("squat", 100), set("squat", 100), set("plank", null), set("row", 60)]),
    );
    expect(
      ramped.sets.map(({ exerciseId, kg, warmup, plannedReps }) => [
        exerciseId,
        kg,
        warmup ?? false,
        plannedReps,
      ]),
    ).toEqual([
      ["squat", 50, true, 8],
      ["squat", 70, true, 5],
      ["squat", 85, true, 3],
      ["squat", 100, false, undefined],
      ["squat", 100, false, undefined],
      ["plank", null, false, undefined],
      ["row", 30, true, 8],
      ["row", 40, true, 5],
      ["row", 50, true, 3],
      ["row", 60, false, undefined],
    ]);
  });

  it("leaves exercises that already have warm-up sets, and skips loads that round to the same step", () => {
    const warmed = workout([set("squat", 40, { warmup: true }), set("squat", 100), set("curl", 5)]);
    expect(coachWarmupSets(warmed).sets.map(({ kg }) => kg)).toEqual([40, 100, 2.5, 5]);
  });
});

const record = (nextKg: number | null, best: { kg: number; reps: number } | null) =>
  ({
    exerciseId: "squat",
    exerciseName: "Squat",
    best: best && { ...best, date: "2026-12-01", workoutId: "w1" },
    last: { date: "2026-12-01", workoutId: "w1" },
    nextKg,
  }) satisfies CoachExerciseRecord;

describe("workout feedback", () => {
  it("moves a running rest and ends it when shortened past now", () => {
    expect(coachAdjustRest(10_000, 5_000, 15)).toBe(25_000);
    expect(coachAdjustRest(10_000, 20_000, 15)).toBe(35_000);
    expect(coachAdjustRest(10_000, 5_000, -15)).toBeUndefined();
  });

  it("counts a heavier load, or more reps at the same load, as a record", () => {
    const best = record(null, { kg: 100, reps: 5 });
    expect(coachSetBeatsRecord(set("squat", 100, { reps: 6, done: true }), best)).toBe(true);
    expect(coachSetBeatsRecord(set("squat", 100, { reps: 5, done: true }), best)).toBe(false);
    expect(
      coachSetBeatsRecord(set("squat", 105, { reps: 5, done: true, warmup: true }), best),
    ).toBe(false);
    expect(coachSetBeatsRecord(set("squat", 60, { reps: 5, done: true }), undefined)).toBe(true);
  });

  it("suggests the next load only while a working set has another load, and applies it", () => {
    const legs = workout([
      set("squat", 50, { warmup: true }),
      set("squat", 100, { reps: 5, done: true }),
      set("squat", 100),
    ]);
    expect(coachLoadSuggestion(legs, record(102.5, null))).toBe(102.5);
    const applied = coachApplyLoad(legs, "squat", 102.5);
    expect(applied.sets.map((item) => item.kg)).toEqual([50, 100, 102.5]);
    expect(coachLoadSuggestion(applied, record(102.5, null))).toBeNull();
  });
});

describe("exercise search", () => {
  it("matches every word across fields in any order and case", () => {
    const curl = ["Hammer curl", "Biceps", "Dumbbell"];
    expect(coachExerciseMatches(curl, "dumbbell CURL")).toBe(true);
    expect(coachExerciseMatches(curl, "")).toBe(true);
    expect(coachExerciseMatches(curl, "barbell curl")).toBe(false);
  });
});
