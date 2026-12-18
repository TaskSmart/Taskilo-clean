import { describe, expect, it } from "vitest";
import {
  shownDistance,
  shownLength,
  shownWeight,
  storedDistance,
  storedLength,
  storedWeight,
} from "./units.js";

describe("Coach units", () => {
  it("keeps metric values as stored", () => {
    expect(shownWeight(61.25, "metric")).toBe(61.25);
    expect(storedDistance(5, "metric")).toBe(5);
    expect(shownLength(80, "metric")).toBe(80);
  });

  it("shows imperial values and stores what was typed in metric", () => {
    expect(shownWeight(100, "imperial")).toBeCloseTo(220.462, 3);
    expect(shownDistance(10, "imperial")).toBeCloseTo(6.2137, 4);
    expect(shownLength(2.54, "imperial")).toBeCloseTo(1, 10);
    expect(shownWeight(storedWeight(135, "imperial"), "imperial")).toBeCloseTo(135, 10);
    expect(shownDistance(storedDistance(3.1, "imperial"), "imperial")).toBeCloseTo(3.1, 10);
    expect(storedLength(32, "imperial")).toBeCloseTo(81.28, 10);
  });
});
