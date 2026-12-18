import { describe, expect, it } from "vitest";
import {
  WORKING_COMPANION_DURATION_MS,
  workingAvatarDuration,
  workingAvatarFrame,
  workingCompanionFrame,
} from "./working-avatar-motion.js";

describe("working avatar motion", () => {
  it("loops cleanly while keeping identity-specific choreography", () => {
    const start = workingAvatarFrame(0, 0);
    const end = workingAvatarFrame(0, 1);
    expect(end.translationY).toBeCloseTo(start.translationY);
    expect(end.scaleX).toBeCloseTo(start.scaleX);
    expect(end.eyeOffsetX).toBeCloseTo(start.eyeOffsetX);
    expect(end.eyeOffsetY).toBeCloseTo(start.eyeOffsetY);
    expect(workingAvatarFrame(0, 0.5)).not.toEqual(workingAvatarFrame(0, 0));
    expect(workingAvatarFrame(2, 0.5)).not.toEqual(workingAvatarFrame(0, 0.5));
    expect(workingAvatarDuration(6)).toBe(1100);
  });

  it("keeps companions steady while the writing motion loops", () => {
    const start = workingCompanionFrame(0);
    const firstBeat = workingCompanionFrame(0.25);
    const middle = workingCompanionFrame(0.5);
    const end = workingCompanionFrame(1);

    expect([start, firstBeat, middle, end].map((frame) => frame.scale)).toEqual([1, 1, 1, 1]);
    expect([start, firstBeat, middle, end].map((frame) => frame.translationY)).toEqual([
      0, 0, 0, 0,
    ]);
    expect([start, firstBeat, middle, end].map((frame) => frame.rotation)).toEqual([0, 0, 0, 0]);
    expect(end.pencilTranslationX).toBeCloseTo(start.pencilTranslationX);
    expect(middle.inkProgress[0]).toBe(1);
    expect(end.inkProgress).toEqual([1, 1, 1]);
    expect(WORKING_COMPANION_DURATION_MS).toBe(1700);
  });
});
