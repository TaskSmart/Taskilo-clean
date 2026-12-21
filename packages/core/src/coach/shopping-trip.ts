import type { CoachEntry, CoachPayload, RpcInput } from "@rakazo/contracts";
import { coachGroceryAmount } from "./coach.js";
import { coachPantryAvailable } from "./pantry-recipes.js";
import { coachAmount, coachConvert } from "./substitution.js";

type Recipe = Extract<CoachPayload, { kind: "recipe" }>;
type Pantry = Extract<CoachPayload, { kind: "pantry_item" }>;
type Shopping = Extract<CoachPayload, { kind: "shopping_item" }>;
export type CoachShoppingTrip = Extract<CoachPayload, { kind: "shopping_trip" }>;
type TripItem = CoachShoppingTrip["items"][number];

const key = (name: string) => name.trim().toLocaleLowerCase();
const round = (value: number) => Math.round(value * 100) / 100;

export function coachShoppingToggle(botId: string, record: CoachEntry): RpcInput<"coach/save"> {
  const { entry, id, date, revision } = record;
  if (entry.kind !== "shopping_item") throw new TypeError("Expected a shopping item");
  return {
    botId,
    id,
    date,
    expectedRevision: revision,
    entry: { ...entry, purchased: !entry.purchased },
  };
}

export type CoachShoppingNeed = {
  name: string;
  quantity: number;
  unit: string;
  /** Covered by stock, or already on the open list; either way not added unless chosen. */
  have: "pantry" | "list" | null;
};

/**
 * What the chosen recipes need, merged by ingredient across recipes, less unexpired pantry stock
 * where the amounts compare. Stock in a unit that does not compare covers the ingredient, for the
 * user to check, rather than being guessed.
 */
export function coachShoppingNeeds({
  recipes,
  pantry,
  list,
  date,
}: {
  recipes: { entry: Recipe; servings: number }[];
  pantry: Pantry[];
  list: Shopping[];
  date: string;
}): CoachShoppingNeed[] {
  const needs: { name: string; quantity: number; unit: string }[] = [];
  for (const { entry, servings } of recipes) {
    const ratio = servings / entry.servings;
    for (const item of entry.items) {
      if (!item.name.trim()) continue;
      const amount = coachAmount(item.portion) ?? coachGroceryAmount(item.portion);
      const quantity = amount.quantity * ratio;
      const same = needs.find(
        (need) =>
          key(need.name) === key(item.name) &&
          coachConvert({ quantity, unit: amount.unit }, need.unit) !== null,
      );
      if (same) same.quantity += coachConvert({ quantity, unit: amount.unit }, same.unit)!;
      else needs.push({ name: item.name.trim(), quantity, unit: amount.unit });
    }
  }
  const stock = pantry.filter((item) => coachPantryAvailable(item, date));
  const listed = new Set(list.filter((item) => !item.purchased).map((item) => key(item.name)));
  return needs.map((need) => {
    if (listed.has(key(need.name)))
      return { ...need, quantity: round(need.quantity), have: "list" };
    const held = stock.filter((item) => key(item.name) === key(need.name));
    const converted = held.map((item) => coachConvert(item, need.unit));
    if (!held.length) return { ...need, quantity: round(need.quantity), have: null };
    if (converted.some((amount) => amount === null))
      return { ...need, quantity: round(need.quantity), have: "pantry" };
    const remaining = need.quantity - converted.reduce<number>((sum, amount) => sum + amount!, 0);
    return remaining > 0
      ? { ...need, quantity: round(remaining), have: null }
      : { ...need, quantity: round(need.quantity), have: "pantry" };
  });
}

/**
 * Pantry changes for bought items: each adds to stock of the same name in a comparable unit,
 * converted to that stock's unit, or starts new stock. Buying never changes what was eaten.
 */
export function coachStockChanges(
  pantry: { id: string; entry: Pantry }[],
  items: Pick<TripItem, "name" | "quantity" | "unit">[],
) {
  const updates = new Map<string, Pantry>();
  const creates: Pantry[] = [];
  for (const item of items) {
    const current = [
      ...pantry.map(({ id, entry }) => ({ id, entry: updates.get(id) ?? entry })),
      ...creates.map((entry) => ({ id: null, entry })),
    ].find(
      ({ entry }) => key(entry.name) === key(item.name) && coachConvert(item, entry.unit) !== null,
    );
    if (!current) {
      creates.push({
        kind: "pantry_item",
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        expiresOn: null,
      });
      continue;
    }
    const entry = {
      ...current.entry,
      quantity: round(current.entry.quantity + coachConvert(item, current.entry.unit)!),
    };
    if (current.id === null) creates[creates.indexOf(current.entry)] = entry;
    else updates.set(current.id, entry);
  }
  return { updates: [...updates].map(([id, entry]) => ({ id, entry })), creates };
}

/** The sum of known prices and how many items have none. */
export function coachTripTotal(items: Pick<TripItem, "price">[]) {
  const known = items.flatMap((item) => (item.price === null ? [] : [item.price]));
  return {
    total: known.length ? round(known.reduce((sum, price) => sum + price, 0)) : null,
    missing: items.length - known.length,
  };
}

/** Whether two trips record the same purchase: the same store and the same items and prices. */
export function coachSameTrip(a: CoachShoppingTrip, b: CoachShoppingTrip) {
  const lines = (trip: CoachShoppingTrip) =>
    trip.items
      .map((item) => [key(item.name), item.quantity, key(item.unit), item.price].join("|"))
      .sort()
      .join("\n");
  return key(a.store) === key(b.store) && lines(a) === lines(b);
}
