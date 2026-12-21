import { CoachPayload } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  coachDistinctWorkouts,
  coachHealthRecords,
  coachSleepMinutes,
  coachSleepWindow,
  coachUnloggedWorkouts,
} from "./health-import.js";

const date = "2026-12-10";
const run = { id: "A1B2-run", name: "Running", minutes: 31.24, kilometers: 5.0349 };

describe("Coach health import records", () => {
  it("gives each metric a stable id per source and day, and workouts one per sample", () => {
    const records = coachHealthRecords(
      {
        steps: 8000,
        distanceMeters: 6123.4,
        activeKcal: 410.6,
        sleepMinutes: 420,
        weightKg: 72.456,
        bodyFatPercent: 18.44,
        workouts: [run, run],
      },
      "ios",
      date,
      new Set(["steps", "distance", "active_energy", "sleep", "weight", "body_fat", "workouts"]),
    );
    expect(records.map(({ recordId }) => recordId)).toEqual([
      "steps:ios:2026-12-10",
      "distance:ios:2026-12-10",
      "active_energy:ios:2026-12-10",
      "sleep:ios:2026-12-10",
      "weight:ios:2026-12-10",
      "body_fat:ios:2026-12-10",
      "workouts:ios:A1B2-run",
    ]);
    expect(records.map(({ entry }) => entry)).toEqual([
      { kind: "steps", steps: 8000, source: "ios" },
      { kind: "distance", meters: 6123, source: "ios" },
      { kind: "active_energy", kcal: 411, source: "ios" },
      { kind: "sleep", minutes: 420, quality: null, notes: "", source: "ios" },
      {
        kind: "check_in",
        weightKg: 72.46,
        waistCm: null,
        bodyFatPercent: null,
        notes: "",
        source: "ios",
      },
      {
        kind: "check_in",
        weightKg: null,
        waistCm: null,
        bodyFatPercent: 18.4,
        notes: "",
        source: "ios",
      },
      {
        kind: "cardio",
        name: "Running",
        minutes: 31.2,
        kilometers: 5.03,
        intervals: [],
        notes: "",
        source: "ios",
      },
    ]);
  });

  it("keeps positive readings valid when display precision would round them to zero", () => {
    const records = coachHealthRecords(
      { workouts: [{ ...run, minutes: 0.03 }], waistCm: 0.04, weightKg: 0.004 },
      "ios",
      date,
      new Set(["workouts", "waist", "weight"]),
    );
    expect(records).toHaveLength(3);
    for (const record of records) expect(CoachPayload.safeParse(record.entry).success).toBe(true);
  });

  it("imports only the metrics turned on, and skips days the store had nothing for", () => {
    const records = coachHealthRecords(
      { steps: 500, sleepMinutes: null, weightKg: 70, workouts: [run] },
      "android",
      date,
      new Set(["steps", "sleep"]),
    );
    expect(records.map(({ metric }) => metric)).toEqual(["steps"]);
  });
});

describe("Coach imported workouts", () => {
  it("leaves out a workout already logged by hand, one logged entry per workout", () => {
    const workouts = [
      { id: "a", minutes: 30 },
      { id: "b", minutes: 32 },
      { id: "c", minutes: 60 },
    ];
    expect(coachUnloggedWorkouts(workouts, [31])).toEqual({
      kept: [workouts[1], workouts[2]],
      matched: 1,
    });
  });

  it("keeps one of two overlapping samples of the same session", () => {
    const minute = 60_000;
    const watch = { id: "watch", startMs: 0, endMs: 40 * minute };
    const app = { id: "app", startMs: 2 * minute, endMs: 38 * minute };
    const later = { id: "later", startMs: 30 * minute, endMs: 90 * minute };
    expect(coachDistinctWorkouts([app, later, watch]).map(({ id }) => id)).toEqual([
      "watch",
      "later",
    ]);
  });
});

describe("Coach imported sleep", () => {
  it("counts overlapping phone and watch intervals once and clips to the night", () => {
    const { fromMs, untilMs } = coachSleepWindow(date);
    expect(untilMs - fromMs).toBe(24 * 3_600_000);
    const hour = 3_600_000;
    const night = untilMs - 14 * hour;
    expect(
      coachSleepMinutes(
        [
          [night, night + 4 * hour],
          [night + 3 * hour, night + 7 * hour],
          [fromMs - hour, fromMs + 0.5 * hour],
        ],
        fromMs,
        untilMs,
      ),
    ).toBe(7 * 60 + 30);
    expect(coachSleepMinutes([], fromMs, untilMs)).toBeNull();
  });
});
