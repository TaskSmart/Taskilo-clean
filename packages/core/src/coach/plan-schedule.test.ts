import { describe, expect, it } from "vitest";
import { coachPlanDaysOn, coachWeekdayName, coachWeekdaysIn } from "./plan-schedule.js";

describe("coachPlanDaysOn", () => {
  const plan = { days: [{ weekdays: [1, 4] }, { weekdays: [3] }, {}, { weekdays: [1] }] };

  it("lists every day scheduled on the date's weekday, in plan order", () => {
    // 2026-12-14 is a Monday.
    expect(coachPlanDaysOn(plan, "2026-12-14")).toEqual([0, 3]);
    expect(coachPlanDaysOn(plan, "2026-12-16")).toEqual([1]);
  });

  it("lists nothing on an unscheduled weekday or for a plan without schedules", () => {
    expect(coachPlanDaysOn(plan, "2026-12-13")).toEqual([]);
    expect(coachPlanDaysOn({ days: [{}, {}] }, "2026-12-14")).toEqual([]);
  });
});

describe("coachWeekdaysIn", () => {
  it("reads full and short weekday names from a heading", () => {
    expect(coachWeekdaysIn("Monday")).toEqual([1]);
    expect(coachWeekdaysIn("Mon & Thu: Upper (45 min)")).toEqual([1, 4]);
    expect(coachWeekdaysIn("Day 1: Upper")).toEqual([]);
  });
});

describe("coachWeekdayName", () => {
  it("names a weekday counted from Sunday in the reader's language", () => {
    expect(coachWeekdayName(1, "en", "long")).toBe("Monday");
    expect(coachWeekdayName(0, "de", "long")).toBe("Sonntag");
  });
});
