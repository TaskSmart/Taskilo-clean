import { CoachGuide, CoachVideo, CoachWorkoutEntry } from "@rakazo/contracts";
import { expect, it } from "vitest";
import type { CoachWorkout } from "./coach.js";
import { newCoachPlan, newCoachSet } from "./coach.js";
import { coachExerciseDrawings } from "./exercise-diagram.js";
import {
  checkCoachSets,
  coachExerciseBlocks,
  coachPrescription,
  coachStrengthKcal,
} from "./workout-session.js";

const press = { ...newCoachSet("press", "Press"), plannedReps: 10, restSeconds: 45 };
const workout: CoachWorkout = {
  kind: "workout",
  status: "in_progress",
  name: "Push",
  sets: [
    press,
    { ...press, reps: 8, kg: 15 },
    { ...newCoachSet("hold", "Hold"), plannedSeconds: 20 },
    press,
  ],
};
it("checks just this round with actual results preferred over the displayed targets", () => {
  const blocks = coachExerciseBlocks(workout);
  expect(blocks.map((b) => [b.start, coachPrescription(b)])).toEqual([
    [0, "10, 8"],
    [2, "1 × 20 s"],
    [3, "1 × 10"],
  ]);
  const next = checkCoachSets(workout, 0, 2, true, 1000);
  expect(next.sets.map((set) => [set.reps, set.done])).toEqual([
    [10, true],
    [8, true],
    [0, false],
    [0, false],
  ]);
  expect(next.restUntil).toBe(46000);
  expect(checkCoachSets(next, 0, 2, false, 3000)).toMatchObject({
    sets: [{ done: false }, { done: false, kg: 15, reps: 8 }, {}, {}],
    restUntil: undefined,
  });
});
it("accepts time targets without adding reps and finishes without a rest", () => {
  const next = checkCoachSets({ ...workout, sets: [workout.sets[2]!] }, 0, 1, true, 0);
  expect(CoachWorkoutEntry.parse({ ...next, status: "complete" }).sets[0]).toMatchObject({
    seconds: 20,
    reps: 0,
    done: true,
  });
  expect(next.restUntil).toBeUndefined();
});
it("does not partially complete a group with missing targets", () => {
  const entry = { ...workout, sets: [press, newCoachSet("press", "Press")] };
  expect(checkCoachSets(entry, 0, 2, true, 0)).toBe(entry);
});
it("uses training minutes and body weight only after work has been logged", () => {
  const entry = { ...workout, bodyWeightKg: 72, minutes: 30 };
  expect(coachStrengthKcal(entry)).toBeNull();
  const saved = checkCoachSets(entry, 0, 1, true, 0);
  expect(coachStrengthKcal(saved)).toBe(90);
  expect(coachStrengthKcal({ ...saved, activity: "vigorous" })).toBe(180);
  expect(coachStrengthKcal({ ...saved, minutes: undefined })).toBeNull();
});
it("assigns training days in calendar order even when Sunday was selected first", () => {
  const plan = newCoachPlan({
    goal: "",
    equipment: "mat",
    days: 3,
    minutes: 30,
    weekdays: [0, 4, 1],
  });
  expect(plan.days.map((day) => day.weekdays)).toEqual([[1], [4], [0]]);
});
it("keeps exercise links external and refuses embedded credentials and script URLs", () => {
  expect(CoachVideo.parse("https://example.test/video")).toBe("https://example.test/video");
  expect(CoachVideo.safeParse("javascript:alert(1)").success).toBe(false);
  expect(CoachVideo.safeParse("https://example.test@other.test/video").success).toBe(false);
});
it("validates the built-in diagrams and rejects unsafe model geometry", () => {
  for (const drawing of Object.values(coachExerciseDrawings))
    expect(CoachGuide.safeParse({ picture: { kind: "diagram", drawing } }).success).toBe(true);
  const drawing = coachExerciseDrawings.squat;
  expect(
    CoachGuide.safeParse({
      picture: {
        kind: "diagram",
        drawing: { ...drawing, end: { ...drawing.end, head: [999, 5] } },
      },
    }).success,
  ).toBe(false);
});
