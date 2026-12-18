import type { CoachPayload } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { coachMeasurementTrends, coachTrendChange } from "./health-trends.js";

const check = (values: Partial<Extract<CoachPayload, { kind: "check_in" }>>) =>
  ({ kind: "check_in", weightKg: null, notes: "", ...values }) satisfies CoachPayload;

describe("Coach measurement trends", () => {
  it("keeps one value per day, a typed one over an imported one, oldest day first", () => {
    const trends = coachMeasurementTrends([
      { date: "2026-12-10", entry: check({ weightKg: 72.4, source: "ios" }) },
      { date: "2026-12-10", entry: check({ weightKg: 72, hipCm: 98 }) },
      { date: "2026-12-03", entry: check({ weightKg: 73.1, source: "android" }) },
      { date: "2026-12-01", entry: { kind: "water", ml: 250 } },
    ]);
    expect(trends).toEqual([
      {
        measurement: "weight",
        points: [
          { date: "2026-12-03", value: 73.1, source: "android" },
          { date: "2026-12-10", value: 72, source: null },
        ],
      },
      { measurement: "hip", points: [{ date: "2026-12-10", value: 98, source: null }] },
    ]);
    expect(coachTrendChange(trends[0]!.points)).toEqual({
      latest: { date: "2026-12-10", value: 72, source: null },
      change: -1.1,
    });
    expect(coachTrendChange(trends[1]!.points)?.change).toBeNull();
  });
});
