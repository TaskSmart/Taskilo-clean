import { describe, expect, it } from "vitest";
import {
  coachAmount,
  coachConvert,
  coachItemTotals,
  coachSubstituteFood,
  coachSubstituteName,
  scaleCoachPortion,
} from "./substitution.js";

const item = (portion: string, kcal: number | null = 200) => ({
  name: "Butter",
  portion,
  kcal,
  protein: 0,
  carbs: null,
  fat: 22,
});
const oil = {
  kind: "food" as const,
  name: "Olive oil",
  portion: "100 ml",
  kcal: 884,
  protein: 0,
  carbs: 0,
  fat: null,
};

describe("coachAmount", () => {
  it("reads decimals with a comma, fractions and bare counts", () => {
    expect(coachAmount("1,5 kg")).toEqual({ quantity: 1.5, unit: "kg" });
    expect(coachAmount("1/2 cup")).toEqual({ quantity: 0.5, unit: "cup" });
    expect(coachAmount("2")).toEqual({ quantity: 2, unit: "" });
  });

  it("has no amount for text without a leading number", () => {
    expect(coachAmount("a handful")).toBeNull();
  });
});

describe("coachConvert", () => {
  it("converts within a dimension and refuses across dimensions", () => {
    expect(coachConvert({ quantity: 2, unit: "tbsp" }, "ml")).toBe(30);
    expect(coachConvert({ quantity: 1, unit: "kg" }, "g")).toBe(1000);
    expect(coachConvert({ quantity: 100, unit: "g" }, "ml")).toBeNull();
  });

  it("matches units it does not know only by name", () => {
    expect(coachConvert({ quantity: 3, unit: "Slices" }, "slices")).toBe(3);
    expect(coachConvert({ quantity: 3, unit: "slices" }, "g")).toBeNull();
  });
});

describe("scaleCoachPortion", () => {
  it("scales an amount and prefixes text without one", () => {
    expect(scaleCoachPortion("300 g", 0.5)).toBe("150 g");
    expect(scaleCoachPortion("a handful", 2)).toBe("2 × a handful");
  });
});

describe("coachSubstituteFood", () => {
  it("scales the food's known values to the ingredient's amount in another unit", () => {
    const swapped = coachSubstituteFood(item("2 tbsp"), "oil", oil);
    expect(swapped).toEqual({
      name: "Olive oil",
      portion: "2 tbsp",
      kcal: 265.2,
      protein: 0,
      carbs: 0,
      fat: null,
    });
  });

  it("leaves every value unknown, never zero, when the amounts cannot be compared", () => {
    const swapped = coachSubstituteFood(item("30 g"), "oil", oil);
    expect([swapped.kcal, swapped.protein, swapped.carbs, swapped.fat]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(swapped.portion).toBe("30 g");
  });

  it("takes the food's portion and keeps its link when the ingredient has no amount", () => {
    expect(coachSubstituteFood(item(""), "oil", oil)).toMatchObject({
      portion: "100 ml",
      kcal: 884,
      foodId: "oil",
    });
  });
});

describe("coachSubstituteName", () => {
  it("keeps the amount and makes the values unknown", () => {
    expect(coachSubstituteName(item("10 g"), " Ghee ")).toEqual({
      name: "Ghee",
      portion: "10 g",
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
    });
  });
});

describe("coachItemTotals", () => {
  it("sums known values and counts the missing ones", () => {
    const totals = coachItemTotals([item("10 g", 72), item("5 g", null)]);
    expect(totals.kcal).toEqual({ value: 72, missing: 1 });
    expect(totals.carbs).toEqual({ value: null, missing: 2 });
  });
});
