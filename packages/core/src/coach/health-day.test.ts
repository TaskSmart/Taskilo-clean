import type { CoachPayload } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { coachHealthDay, coachHealthValues, coachTypedFirst } from "./health-day.js";

const check = (values: Partial<Extract<CoachPayload, { kind: "check_in" }>>) =>
  ({
    kind: "check_in",
    weightKg: null,
    waistCm: null,
    bodyFatPercent: null,
    notes: "",
    ...values,
  }) satisfies CoachPayload;

describe("Coach health day", () => {
  it("takes the newest phone's totals without adding two phones together", () => {
    const day = coachHealthDay([
      { kind: "distance", meters: 4000, source: "android" },
      { kind: "steps", steps: 6000, source: "android" },
      { kind: "steps", steps: 9000, source: "ios" },
      { kind: "distance", meters: 7000, source: "ios" },
    ]);
    expect(day).toMatchObject({
      steps: 6000,
      stepSource: "android",
      distanceMeters: 4000,
      healthSources: { steps: "android", distance: "android" },
    });
  });

  it("lets a manual sleep or weight entry win over an imported one, whichever is newer", () => {
    const imported = coachHealthDay([
      { kind: "sleep", minutes: 400, quality: null, notes: "", source: "ios" },
      check({ weightKg: 72.4, source: "ios" }),
      { kind: "sleep", minutes: 450, quality: 4, notes: "" },
      check({ weightKg: 73, notes: "Morning" }),
      check({ bodyFatPercent: 18, source: "ios" }),
    ]);
    expect(imported).toMatchObject({
      sleepMinutes: 450,
      weightKg: 73,
      bodyFatPercent: 18,
      healthSources: { body_fat: "ios" },
    });
    expect(imported.healthSources).not.toHaveProperty("sleep");
    expect(imported.healthSources).not.toHaveProperty("weight");
  });

  it("orders each day's typed entry ahead of newer imports, keeping days newest first", () => {
    const rows = [
      { id: "imported-new", date: "2026-12-02", entry: check({ weightKg: 72, source: "ios" }) },
      { id: "typed", date: "2026-12-02", entry: check({ weightKg: 71 }) },
      { id: "typed-older", date: "2026-12-02", entry: check({ weightKg: 70.5 }) },
      { id: "earlier-day", date: "2026-12-01", entry: check({ weightKg: 73, source: "ios" }) },
    ];
    expect(coachTypedFirst(rows).map(({ id }) => id)).toEqual([
      "typed",
      "typed-older",
      "imported-new",
      "earlier-day",
    ]);
  });
});

describe("Coach health values", () => {
  it("lists imports by metric and source, adding up workout minutes and leaving manual entries out", () => {
    const cardio = (minutes: number) =>
      ({
        kind: "cardio",
        name: "Run",
        minutes,
        kilometers: null,
        intervals: [],
        notes: "",
        source: "android",
      }) satisfies CoachPayload;
    expect(
      coachHealthValues([
        { recordId: "workouts:android:x1", entry: cardio(20) },
        { recordId: "workouts:android:x2", entry: cardio(15.5) },
        {
          recordId: "weight:android:2026-12-10",
          entry: check({ weightKg: 70, source: "android" }),
        },
        {
          recordId: "7f0c7a9e-58f5-4b6b-9a44-7c6a1c1f0a11",
          entry: { kind: "sleep", minutes: 420, quality: null, notes: "" },
        },
      ]),
    ).toEqual([
      { metric: "workouts", source: "android", value: 35.5 },
      { metric: "weight", source: "android", value: 70 },
    ]);
  });
});
