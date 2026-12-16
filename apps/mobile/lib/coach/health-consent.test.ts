import { describe, expect, it, vi } from "vitest";
import type { CoachHealthConsent } from "./health-consent";
import {
  parseCoachHealthConsent,
  withCoachHealthDenied,
  withCoachHealthMetric,
} from "./health-consent";

vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));

describe("Coach health consent", () => {
  it("keeps a refused metric on and says so, and forgets the refusal when it is turned off", () => {
    const on = withCoachHealthMetric({ metrics: ["steps"], denied: [] }, "sleep", true, true);
    expect(on).toEqual({ metrics: ["steps", "sleep"], denied: ["sleep"] });
    expect(withCoachHealthMetric(on, "sleep", false, false)).toEqual({
      metrics: ["steps"],
      denied: [],
    });
  });

  it("replaces refusals after an import, so access restored in system settings clears them", () => {
    const consent: CoachHealthConsent = {
      metrics: ["steps", "sleep", "weight"],
      denied: ["sleep"],
    };
    expect(withCoachHealthDenied(consent, ["weight", "waist"])).toEqual({
      metrics: ["steps", "sleep", "weight"],
      denied: ["weight"],
    });
  });

  it("reads stored choices defensively, dropping unknown metrics and refusals of metrics off", () => {
    expect(
      parseCoachHealthConsent(JSON.stringify({ metrics: ["steps", "oura"], denied: ["sleep"] })),
    ).toEqual({ metrics: ["steps"], denied: [] });
    expect(parseCoachHealthConsent("{not json")).toEqual({ metrics: [], denied: [] });
  });
});
