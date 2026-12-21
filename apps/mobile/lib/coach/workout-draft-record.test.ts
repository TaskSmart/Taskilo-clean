import { newCoachEntry } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { CoachWorkoutDraftRecord } from "./workout-draft-record";

const kept = {
  owner: "owner",
  botId: "bot",
  id: "8c7c4a1e-6f0e-4b8e-9d0a-0d1f6c2b3a45",
  date: "2026-12-11",
  revision: 0,
};

describe("CoachWorkoutDraftRecord", () => {
  it("reads back a workout just started, before it has a name or any sets", () => {
    const entry = newCoachEntry("workout");
    expect(CoachWorkoutDraftRecord.parse({ ...kept, entry }).entry).toEqual(entry);
    const named = { ...entry, name: "QA offline workout" };
    expect(CoachWorkoutDraftRecord.parse({ ...kept, entry: named }).entry).toEqual(named);
  });

  it("keeps what was last sent against its revision", () => {
    const entry = { ...newCoachEntry("workout"), name: "Legs" };
    const sent = { revision: 0, entry };
    expect(CoachWorkoutDraftRecord.parse({ ...kept, entry, sent }).sent).toEqual(sent);
  });

  it("refuses anything that is not an unfinished workout", () => {
    const done = { kind: "workout", name: "Legs", status: "complete", sets: [] };
    expect(CoachWorkoutDraftRecord.safeParse({ ...kept, entry: done }).success).toBe(false);
    const meal = { kind: "meal", name: "Lunch", source: "manual", items: [] };
    expect(CoachWorkoutDraftRecord.safeParse({ ...kept, entry: meal }).success).toBe(false);
  });
});
