import { describe, expect, it } from "vitest";
import { coachPantryRecipes } from "./pantry-recipes.js";

const recipe = (id: string, ...names: string[]) => ({
  id,
  entry: {
    kind: "recipe" as const,
    name: id,
    servings: 2,
    instructions: "",
    items: names.map((name) => ({
      name,
      portion: "",
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
    })),
  },
});
const stock = (name: string, expiresOn: string | null = null, quantity = 1) => ({
  kind: "pantry_item" as const,
  name,
  quantity,
  unit: "",
  expiresOn,
});

describe("coachPantryRecipes", () => {
  it("puts recipes using soon-expiring stock first, then those using more of what is in stock", () => {
    const ranked = coachPantryRecipes(
      [
        recipe("Soup", "Onion", "Carrot", "Leek"),
        recipe("Salad", "Tomato", "Cucumber"),
        recipe("Toast", "Bread"),
      ],
      [stock("onion"), stock("Tomato"), stock("Cucumber "), stock("Leek", "2026-12-13")],
      "2026-12-11",
    );
    expect(
      ranked.map(({ recipe, inPantry, ingredients, expiringSoon }) => [
        recipe.id,
        inPantry,
        ingredients,
        expiringSoon,
      ]),
    ).toEqual([
      ["Soup", 2, 3, true],
      ["Salad", 2, 2, false],
    ]);
  });

  it("ignores expired and used-up stock", () => {
    expect(
      coachPantryRecipes(
        [recipe("Soup", "Onion", "Leek")],
        [stock("Onion", "2026-12-10"), stock("Leek", null, 0)],
        "2026-12-11",
      ),
    ).toEqual([]);
  });
});
