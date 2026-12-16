import { describe, expect, it } from "vitest";
import {
  botCompanionId,
  DEFAULT_TASKILO_COMPANION_ID,
  isTaskiloCompanionId,
  resolveTaskiloCompanionId,
  TASKILO_COMPANION_IDS,
  TASKILO_COMPANIONS,
  TASKILO_DOJO_DESIGN_SYSTEM,
  TASKILO_MASCOT_CLASSES,
  TASKILO_MASCOT_STATE_IDS,
  taskiloCompanion,
} from "./index.js";

describe("Taskilo companions", () => {
  it("uses companion art only for an explicitly saved companion in the Taskilo style", () => {
    expect(botCompanionId("#10B981", "rakazo")).toBeUndefined();
    expect(botCompanionId("companion:nori", "rakazo")).toBe("nori");
    expect(botCompanionId("companion:nori", "organic")).toBeUndefined();
  });
  it("keeps the stable companion IDs while using the Taskilo logo artwork system", () => {
    expect(TASKILO_COMPANION_IDS).toEqual([
      "cloud",
      "sprout",
      "ember",
      "luna",
      "sunny",
      "pebble",
      "mochi",
      "ripple",
      "bleuy",
      "forti",
      "oyama",
      "boxi",
      "kilo",
      "sora",
      "miko",
      "nori",
    ]);
    expect(DEFAULT_TASKILO_COMPANION_ID).toBe("cloud");
  });

  it("keeps stable, unique saved identifiers", () => {
    expect(new Set(TASKILO_COMPANION_IDS).size).toBe(TASKILO_COMPANION_IDS.length);
    expect(TASKILO_COMPANIONS.map(({ id }) => id)).toEqual(TASKILO_COMPANION_IDS);
  });

  it("keeps every mascot in a named class", () => {
    expect(
      TASKILO_COMPANIONS.filter(({ mascotClass }) => mascotClass === "originals"),
    ).toHaveLength(12);
    expect(TASKILO_COMPANIONS.filter(({ mascotClass }) => mascotClass === "dojo")).toHaveLength(4);
    expect(TASKILO_MASCOT_CLASSES.map(({ id }) => id)).toEqual(["originals", "dojo"]);
  });

  it("defines the full Dojo state and theme contract", () => {
    expect(TASKILO_MASCOT_STATE_IDS).toEqual([
      "idle",
      "working",
      "listening",
      "speaking",
      "celebrating",
    ]);
    expect(TASKILO_DOJO_DESIGN_SYSTEM.belt.construction).toBe("T-knot");
    expect(Object.keys(TASKILO_DOJO_DESIGN_SYSTEM.themes)).toEqual(["light", "dark"]);
  });

  it("falls back safely when a saved identifier is missing or obsolete", () => {
    expect(resolveTaskiloCompanionId(undefined)).toBe(DEFAULT_TASKILO_COMPANION_ID);
    expect(resolveTaskiloCompanionId("recast-pet")).toBe(DEFAULT_TASKILO_COMPANION_ID);
    expect(taskiloCompanion(null).id).toBe(DEFAULT_TASKILO_COMPANION_ID);
  });

  it("recognizes every supported identifier", () => {
    for (const id of TASKILO_COMPANION_IDS) expect(isTaskiloCompanionId(id)).toBe(true);
    expect(isTaskiloCompanionId("unknown")).toBe(false);
  });

  it("provides bounded deterministic motion profiles", () => {
    for (const companion of TASKILO_COMPANIONS) {
      expect(companion.motion.blinkPeriodSeconds).toBeGreaterThan(3);
      expect(companion.motion.idleLift).toBeGreaterThanOrEqual(0);
      expect(companion.motion.successLift).toBeGreaterThan(companion.motion.idleLift);
      expect(companion.faceOffsetPercent).toBeGreaterThanOrEqual(-10);
      expect(companion.faceOffsetPercent).toBeLessThanOrEqual(10);
      expect(companion.png).toBe(`${companion.id}.png`);
      expect(companion.webp).toBe(`${companion.id}.webp`);
    }
  });
});
