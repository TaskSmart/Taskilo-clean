import { describe, expect, it } from "vitest";
import {
  changeCoachCardio,
  coachActivityEntry,
  coachActivityProgress,
  coachWalkKcal,
} from "./activity.js";

const target = { mode: "intervals", workSeconds: 30, restSeconds: 10, rounds: 3 } as const;

describe("Coach intervals", () => {
  it("switches to recovery before the next round and ends after the last work", () => {
    expect(coachActivityProgress(target, 35)).toMatchObject({
      round: 1,
      recovering: true,
      remaining: 5,
    });
    expect(coachActivityProgress(target, 40)).toMatchObject({
      round: 2,
      recovering: false,
      remaining: 30,
    });
    expect(coachActivityProgress(target, 110)).toMatchObject({ finished: true, remaining: 0 });
  });

  it("records the part of the workout actually performed at review time", () => {
    const setup = {
      kind: "exercise",
      category: "cardio",
      name: "Run intervals",
      equipment: "",
      instructions: "",
      cardioTarget: target,
    } as const;
    expect(coachActivityEntry("setup", setup, 51, 0)).toMatchObject({
      exerciseId: "setup",
      minutes: 51 / 60,
      intervals: [
        { workSeconds: 30, restSeconds: 10 },
        { workSeconds: 11, restSeconds: 0 },
      ],
    });
  });
});

describe("Coach walking energy", () => {
  it("estimates active energy for a moderate level walk and excludes resting energy", () => {
    expect(coachWalkKcal(30, 2.4, 70)).toBe(98);
  });
  it("does not guess a missing weight or extrapolate a run", () => {
    expect(coachWalkKcal(30, 2.4, null)).toBeNull();
    expect(coachWalkKcal(30, 6, 70)).toBeNull();
  });
  it("drops a stale estimate after a distance correction and keeps a manual reading", () => {
    const walk = {
      kind: "cardio" as const,
      exerciseId: "walk",
      name: "Walk",
      minutes: 30,
      kilometers: 2.4,
      intervals: [],
      notes: "",
      energy: { kcal: 98, source: "walking_estimate" as const },
    };
    expect(changeCoachCardio(walk, { kilometers: 3 }).energy).toBeUndefined();
    const manual = { kcal: 0, source: "manual" as const };
    expect(changeCoachCardio({ ...walk, energy: manual }, { kilometers: 3 }).energy).toEqual(
      manual,
    );
  });
});
