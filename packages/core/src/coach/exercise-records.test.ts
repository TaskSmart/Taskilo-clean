import { describe, expect, it } from "vitest";
import type { CoachWorkout } from "./coach.js";
import { coachWorkoutVolume } from "./coach.js";
import { coachExerciseRecords, startCoachWorkout } from "./exercise-records.js";

type Set = Partial<CoachWorkout["sets"][number]>;
const workout = (
  id: string,
  date: string,
  sets: Set[],
  status: CoachWorkout["status"] = "complete",
) => ({
  id,
  date,
  entry: {
    kind: "workout" as const,
    name: "Day",
    status,
    sets: sets.map((set) => ({
      exerciseId: "squat",
      exerciseName: "Squat",
      reps: 5,
      kg: 60,
      done: true,
      plannedReps: 5,
      ...set,
    })),
  },
});

describe("Coach exercise records", () => {
  it("keeps the heaviest set, preferring more repetitions and then the earliest session", () => {
    const [squat] = coachExerciseRecords([
      workout("a", "2026-12-01", [{ kg: 80, reps: 3 }]),
      workout("b", "2026-12-03", [{ kg: 80, reps: 5 }]),
      workout("c", "2026-12-05", [
        { kg: 80, reps: 5 },
        { kg: 70, reps: 8 },
      ]),
    ]);
    expect(squat?.best).toEqual({ kg: 80, reps: 5, date: "2026-12-03", workoutId: "b" });
    expect(squat?.last).toEqual({ date: "2026-12-05", workoutId: "c" });
  });

  it("steps the load up only after every planned repetition at one load", () => {
    const reached = coachExerciseRecords([workout("a", "2026-12-01", [{}, {}])]);
    const missed = coachExerciseRecords([workout("a", "2026-12-01", [{}, { reps: 4 }])]);
    const skipped = coachExerciseRecords([
      workout("a", "2026-12-01", [{}, { done: false, reps: 0 }]),
    ]);
    expect([reached, missed, skipped].map(([record]) => record?.nextKg)).toEqual([62.5, 60, 60]);
  });

  it("leaves warm-up sets out and holds the load after a set with nothing in reserve", () => {
    const [warmed] = coachExerciseRecords([
      workout("a", "2026-12-01", [{ kg: 100, reps: 8, warmup: true, plannedReps: undefined }, {}]),
    ]);
    expect(warmed?.best?.kg).toBe(60);
    expect(warmed?.nextKg).toBe(62.5);
    const [spent] = coachExerciseRecords([workout("a", "2026-12-01", [{}, { repsInReserve: 0 }])]);
    expect(spent?.nextKg).toBe(60);
    expect(coachWorkoutVolume(workout("a", "2026-12-01", [{ warmup: true }, {}]).entry)).toBe(300);
  });

  it("suggests no load for bodyweight work and ignores unfinished workouts", () => {
    expect(
      coachExerciseRecords([workout("a", "2026-12-01", [{ kg: null }])])[0]?.nextKg,
    ).toBeNull();
    expect(coachExerciseRecords([workout("a", "2026-12-01", [{}], "in_progress")])).toEqual([]);
  });

  it("prefills a planned day with the suggested load, leaving each set to be confirmed", () => {
    const records = coachExerciseRecords([workout("a", "2026-12-01", [{}])]);
    const day = {
      name: "Legs",
      minutes: 30,
      exercises: [
        { exerciseId: "squat", exerciseName: "Squat", sets: 2, reps: 5, restSeconds: 90 },
      ],
    };
    const started = startCoachWorkout(day, records);
    expect(started.sets.map(({ kg, done }) => ({ kg, done }))).toEqual([
      { kg: 62.5, done: false },
      { kg: 62.5, done: false },
    ]);
    expect(startCoachWorkout(day).sets[0]?.kg).toBeNull();
  });
});
