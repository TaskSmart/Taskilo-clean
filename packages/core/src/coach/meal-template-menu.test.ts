import { describe, expect, it } from "vitest";
import { coachMenuMatches, coachMenuRecords } from "./meal-template.js";

const recipe = (name: string) => ({
  name,
  servings: 2,
  instructions: "",
  items: [{ name: "Rice", portion: "200 g", kcal: 700, protein: null, carbs: null, fat: null }],
});
const saved = [{ id: "saved-curry", entry: { ...recipe("Curry"), kind: "recipe" as const } }];

describe("coachMenuMatches", () => {
  it("previews the same ingredients and yield that will be scheduled", () => {
    const meals = coachMenuMatches(
      ["Curry", "Soup", "soup"].map((name, index) => ({
        date: "2026-12-12",
        recipe: { ...recipe(name), servings: index + 4 },
        servings: 1,
      })),
      saved,
    );
    expect(meals.map((meal) => meal.recipe.servings)).toEqual([2, 5, 5]);
  });
  it("uses a saved recipe of the same name and marks others new", () => {
    const meals = coachMenuMatches(
      [
        { date: "2026-12-12", recipe: recipe(" curry "), servings: 1 },
        { date: "2026-12-13", recipe: recipe("Stew"), servings: 1 },
      ],
      saved,
    );
    expect(meals.map((meal) => meal.recipeId)).toEqual(["saved-curry", null]);
  });
});

describe("coachMenuRecords", () => {
  it("creates a new recipe once and plans every meal on its date with its servings", () => {
    let next = 0;
    const meals = coachMenuMatches(
      [
        { date: "2026-12-12", recipe: recipe("Stew"), servings: 1 },
        { date: "2026-12-13", recipe: recipe("stew"), servings: 1.5 },
        { date: "2026-12-14", recipe: recipe("Curry"), servings: 2 },
      ],
      saved,
    );
    const { recipes, planned } = coachMenuRecords(meals, saved, () => `new-${next++}`);
    expect(recipes.map(({ id, entry }) => [id, entry.name])).toEqual([["new-0", "Stew"]]);
    expect(planned.map(({ date, entry }) => [date, entry.recipeId, entry.servings])).toEqual([
      ["2026-12-12", "new-0", 1],
      ["2026-12-13", "new-0", 1.5],
      ["2026-12-14", "saved-curry", 2],
    ]);
  });
});
