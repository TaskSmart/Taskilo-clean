import { expect, it } from "vitest";
import { recipeDirectory } from "./catalog.js";

it("pairs each ingredient with its own amount, preserving gaps and unknown nutrition", () => {
  const [row] = recipeDirectory.parse({
    meals: [
      {
        idMeal: "10",
        strMeal: "Soup",
        strIngredient1: "Peas",
        strMeasure1: "1 cup",
        strIngredient3: "Mint",
        strMeasure3: "3 leaves",
        strInstructions: "Simmer and blend.",
      },
    ],
  });
  expect(row?.entry).toMatchObject({
    kind: "recipe",
    servings: 1,
    instructions: "Simmer and blend.",
    items: [
      { name: "Peas", portion: "1 cup", kcal: null },
      { name: "Mint", portion: "3 leaves", protein: null },
    ],
  });
});
it("distinguishes an empty search from a broken response", () => {
  expect(recipeDirectory.parse({ meals: null })).toEqual([]);
  expect(() => recipeDirectory.parse({ message: "unavailable" })).toThrow();
});
