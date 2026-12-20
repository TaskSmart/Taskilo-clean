import { COACH_HEALTH_METRICS, CoachSummaryBlock } from "@rakazo/contracts";
import { coachHealthRecords, coachHealthValues, coachSleepWindow } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { coachHealthEmpty, coachHealthReadings } from "./health-readings";

const date = "2026-12-10";
const name = (activity: string) => `Name ${activity}`;

describe("Coach health readings", () => {
  it("leaves refused metrics out and marks read but empty ones as null", () => {
    const { readings, denied } = coachHealthReadings(
      { denied: ["sleep", "unknown"], steps: 4321.4, bodyFatPercent: 0 },
      ["steps", "sleep", "weight", "body_fat"],
      date,
      name,
    );
    expect(denied).toEqual(["sleep"]);
    expect(readings).toEqual({ steps: 4321, weightKg: null, bodyFatPercent: null });
    expect(coachHealthEmpty(readings)).toEqual(["weight", "body_fat"]);
  });

  it("turns sleep intervals into minutes and keeps one of two copies of a workout", () => {
    const { fromMs } = coachSleepWindow(date);
    const hour = 3_600_000;
    const night = fromMs + 11 * hour;
    const { readings } = coachHealthReadings(
      {
        sleep: [night, night + 6 * hour, night + 5 * hour, night + 8 * hour],
        workouts: [
          {
            id: "watch-1",
            activity: "running",
            startMs: 0,
            endMs: 1_800_000,
            minutes: 30,
            meters: 5100,
          },
          { id: "app-2", activity: "running", startMs: 60_000, endMs: 1_740_000, minutes: 28 },
          { id: "bad id!", activity: "yoga", startMs: 4e6, endMs: 5e6, minutes: 16 },
        ],
      },
      ["sleep", "workouts"],
      date,
      name,
    );
    expect(readings).toEqual({
      sleepMinutes: 480,
      workouts: [{ id: "watch-1", name: "Name running", minutes: 30, kilometers: 5.1 }],
    });
  });
});

it("can display every supported Apple Health measurement in a private card without storing readings in the message", () => {
  const metrics = COACH_HEALTH_METRICS.ios;
  const { fromMs } = coachSleepWindow(date);
  const { readings } = coachHealthReadings(
    {
      steps: 1234,
      distanceMeters: 987,
      activeKcal: 230,
      restingHeartRate: 62,
      sleep: [fromMs, fromMs + 3600000],
      weightKg: 77,
      bodyFatPercent: 18,
      waistCm: 85,
      waterMl: 720,
      workouts: [{ id: "sample", activity: "walking", startMs: 1000, endMs: 1201000, minutes: 20 }],
    },
    [...metrics],
    date,
    name,
  );
  const values = coachHealthValues(coachHealthRecords(readings, "ios", date, new Set(metrics)));
  expect(Object.fromEntries(values.map(({ metric, value }) => [metric, value]))).toEqual({
    steps: 1234,
    distance: 987,
    active_energy: 230,
    resting_heart_rate: 62,
    sleep: 60,
    weight: 77,
    body_fat: 18,
    waist: 85,
    hydration: 720,
    workouts: 20,
  });
  for (const view of [...metrics, "health"]) {
    const reference = { kind: "coach_summary", view, date };
    expect(CoachSummaryBlock.parse({ ...reference, readings })).toEqual(reference);
  }
});
