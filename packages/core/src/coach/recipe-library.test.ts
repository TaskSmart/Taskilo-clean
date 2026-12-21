import { CoachRecipeEntry } from "@rakazo/contracts";
import { expect, it } from "vitest";
import {
  browseCoachRecipes,
  coachLibraryRecipe,
  mergeScannedIngredients,
} from "./recipe-library.js";

it("keeps user corrections and quantities when adding another scan", () => {
  expect(
    mergeScannedIngredients("2 eggs, beaten\nTomatoes", ["tomatoes", " Onion ", "onion"]),
  ).toBe("2 eggs, beaten\nTomatoes\nOnion");
});

it("filters dishes by cuisine, ingredient and diet together", () => {
  expect(browseCoachRecipes("Moroccan chickpea", "vegetarian").map((dish) => dish.name)).toContain(
    "Chickpea and apricot tagine",
  );
  expect(browseCoachRecipes("sardine", "vegetarian")).toEqual([]);
  expect(browseCoachRecipes("Ethiopian lentil", "vegan").map((dish) => dish.name)).toContain(
    "Misir wot",
  );
});

it("opens every library dish as a valid editable recipe without inventing calories", () => {
  for (const dish of browseCoachRecipes("")) {
    const draft = coachLibraryRecipe(dish);
    expect(CoachRecipeEntry.parse(draft)).toEqual(draft);
    expect(draft.items.every((item) => item.kcal === null)).toBe(true);
    draft.items.pop();
    expect(coachLibraryRecipe(dish).items).toHaveLength(dish.ingredients.length);
  }
});
