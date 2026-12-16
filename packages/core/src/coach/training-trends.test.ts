import { describe, expect, it } from "vitest";
import type { CoachWorkout } from "./coach.js";
import { newCoachSet } from "./coach.js";
import { coachWorkoutTrends } from "./training-trends.js";

const workout = (
  id: string,
  date: string,
  sets: Partial<CoachWorkout["sets"][number]>[],
  status: CoachWorkout["status"] = "complete",
) => ({
  id,
  date,
  entry: {
    kind: "workout" as const,
    name: "Day",
    status,
    sets: sets.map((set) => ({ ...newCoachSet("squat", "Squat"), reps: 5, done: true, ...set })),
  },
});

describe("Coach workout trends", () => {
  it("charts completed workouts oldest first, leaving out warm-ups, unloaded and open workouts", () => {
    const trends = coachWorkoutTrends([
      workout("b", "2026-12-08", [{ kg: 80 }, { kg: 85 }, { kg: 40, warmup: true }]),
      workout("a", "2026-12-05", [
        { kg: 75 },
        { exerciseId: "plank", exerciseName: "Plank", kg: null },
      ]),
      workout("c", "2026-12-10", [{ kg: 90 }], "in_progress"),
    ]);
    expect(trends.sessions).toEqual([
      { workoutId: "a", date: "2026-12-05", volume: 375 },
      { workoutId: "b", date: "2026-12-08", volume: 825 },
    ]);
    expect(trends.exercises).toEqual([
      {
        exerciseId: "squat",
        exerciseName: "Squat",
        points: [
          { workoutId: "a", date: "2026-12-05", kg: 75 },
          { workoutId: "b", date: "2026-12-08", kg: 85 },
        ],
      },
    ]);
  });

  it("keeps only the latest sessions", () => {
    const trends = coachWorkoutTrends(
      [workout("a", "2026-12-01", [{ kg: 50 }]), workout("b", "2026-12-02", [{ kg: 55 }])],
      1,
    );
    expect(trends.sessions.map(({ workoutId }) => workoutId)).toEqual(["b"]);
    expect(trends.exercises[0]?.points.map(({ kg }) => kg)).toEqual([55]);
  });
});
