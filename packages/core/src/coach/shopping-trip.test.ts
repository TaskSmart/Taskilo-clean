import { describe, expect, it } from "vitest";
import {
  coachSameTrip,
  coachShoppingNeeds,
  coachStockChanges,
  coachTripTotal,
} from "./shopping-trip.js";

const ingredient = (name: string, portion: string) => ({
  name,
  portion,
  kcal: null,
  protein: null,
  carbs: null,
  fat: null,
});
const recipe = (servings: number, ...items: ReturnType<typeof ingredient>[]) => ({
  kind: "recipe" as const,
  name: "Recipe",
  servings,
  instructions: "",
  items,
});
const pantry = (name: string, quantity: number, unit: string, expiresOn: string | null = null) => ({
  kind: "pantry_item" as const,
  name,
  quantity,
  unit,
  expiresOn,
});
const date = "2026-12-11";

describe("coachShoppingNeeds", () => {
  it("merges an ingredient across recipes in comparable units and scales to servings", () => {
    const needs = coachShoppingNeeds({
      recipes: [
        { entry: recipe(2, ingredient("Rice", "200 g")), servings: 4 },
        { entry: recipe(1, ingredient("rice", "0.1 kg")), servings: 1 },
      ],
      pantry: [],
      list: [],
      date,
    });
    expect(needs).toEqual([{ name: "Rice", quantity: 500, unit: "g", have: null }]);
  });

  it("buys only what unexpired stock does not cover", () => {
    const needs = coachShoppingNeeds({
      recipes: [{ entry: recipe(1, ingredient("Milk", "1 l")), servings: 1 }],
      pantry: [pantry("Milk", 250, "ml"), pantry("Milk", 500, "ml", "2026-12-01")],
      list: [],
      date,
    });
    expect(needs).toEqual([{ name: "Milk", quantity: 0.75, unit: "l", have: null }]);
  });

  it("leaves stock in a unit that does not compare for the user to check", () => {
    const [need] = coachShoppingNeeds({
      recipes: [{ entry: recipe(1, ingredient("Eggs", "200 g")), servings: 1 }],
      pantry: [pantry("Eggs", 6, "")],
      list: [],
      date,
    });
    expect(need).toMatchObject({ quantity: 200, unit: "g", have: "pantry" });
  });

  it("marks an ingredient already on the open list", () => {
    const [need] = coachShoppingNeeds({
      recipes: [{ entry: recipe(1, ingredient("Basil", "")), servings: 1 }],
      pantry: [],
      list: [{ kind: "shopping_item", name: "basil", quantity: 1, unit: "", purchased: false }],
      date,
    });
    expect(need).toMatchObject({ quantity: 1, unit: "", have: "list" });
  });
});

describe("coachStockChanges", () => {
  it("adds bought amounts to matching stock in its unit and starts new stock otherwise", () => {
    const changes = coachStockChanges(
      [{ id: "flour", entry: pantry("Flour", 1, "kg") }],
      [
        { name: "flour", quantity: 500, unit: "g" },
        { name: "Eggs", quantity: 6, unit: "" },
        { name: "eggs", quantity: 6, unit: "" },
      ],
    );
    expect(changes.updates).toEqual([{ id: "flour", entry: pantry("Flour", 1.5, "kg") }]);
    expect(changes.creates).toEqual([pantry("Eggs", 12, "")]);
  });
});

describe("coachTripTotal", () => {
  it("sums known prices and counts the missing ones", () => {
    expect(coachTripTotal([{ price: 1.2 }, { price: null }, { price: 3.35 }])).toEqual({
      total: 4.55,
      missing: 1,
    });
  });
});

describe("coachSameTrip", () => {
  it("matches the same purchase whatever the item order or letter case", () => {
    const item = (name: string, price: number) => ({ name, quantity: 1, unit: "", price });
    const trip = (store: string, ...items: ReturnType<typeof item>[]) => ({
      kind: "shopping_trip" as const,
      store,
      source: "receipt" as const,
      items,
    });
    expect(
      coachSameTrip(
        trip("Corner", item("Milk", 1), item("Bread", 2)),
        trip("corner", item("bread", 2), item("milk", 1)),
      ),
    ).toBe(true);
    expect(coachSameTrip(trip("Corner", item("Milk", 1)), trip("Corner", item("Milk", 1.1)))).toBe(
      false,
    );
  });
});
