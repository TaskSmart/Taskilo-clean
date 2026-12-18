import { describe, expect, it } from "vitest";
import { coachMealFromTemplate, coachTemplateFrom, scaleCoachRecipe } from "./meal-template.js";

const oats = { name: "Oats", portion: "80 g", kcal: 300, protein: 10, carbs: null, fat: 6 };

describe("coachTemplateFrom", () => {
  it("keeps one serving of a recipe and leaves unknown values unknown", () => {
    const template = coachTemplateFrom({
      kind: "recipe",
      name: "Porridge",
      servings: 4,
      instructions: "",
      items: [{ ...oats, portion: "320 g", kcal: 1200 }],
    });
    expect(template.items).toEqual([
      { name: "Oats", portion: "80 g", kcal: 300, protein: 2.5, carbs: null, fat: 1.5 },
    ]);
  });

  it("drops the saved-food link so a template holds its own values", () => {
    const template = coachTemplateFrom({
      kind: "meal",
      name: "Breakfast",
      source: "manual",
      items: [{ ...oats, foodId: "food-1" }],
    });
    expect(template.items[0]).not.toHaveProperty("foodId");
  });
});

describe("coachMealFromTemplate", () => {
  it("scales portions and known values to the servings eaten as a manual meal", () => {
    const meal = coachMealFromTemplate(
      { kind: "meal_template", name: "Breakfast", items: [oats] },
      1.5,
      "08:00",
    );
    expect(meal).toEqual({
      kind: "meal",
      name: "Breakfast",
      source: "manual",
      time: "08:00",
      items: [{ name: "Oats", portion: "120 g", kcal: 450, protein: 15, carbs: null, fat: 9 }],
    });
  });
});

describe("scaleCoachRecipe", () => {
  it("resizes every amount and known value, keeping unknowns unknown", () => {
    const recipe = {
      kind: "recipe" as const,
      name: "Soup",
      servings: 4,
      instructions: "",
      items: [
        { name: "Lentils", portion: "400 g", kcal: 1400, protein: null, carbs: 240, fat: 4 },
        { name: "Stock", portion: "1 l", kcal: null, protein: null, carbs: null, fat: null },
      ],
    };
    expect(scaleCoachRecipe(recipe, 2)).toEqual({
      ...recipe,
      servings: 2,
      items: [
        { name: "Lentils", portion: "200 g", kcal: 700, protein: null, carbs: 120, fat: 2 },
        { name: "Stock", portion: "0.5 l", kcal: null, protein: null, carbs: null, fat: null },
      ],
    });
  });
});
