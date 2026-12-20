import type { CoachPayload } from "@rakazo/contracts";

type Pantry = Extract<CoachPayload, { kind: "pantry_item" }>;
type Recipe = Extract<CoachPayload, { kind: "recipe" }>;

export function coachPantryAvailable(item: Pantry, date: string) {
  return item.quantity > 0 && (item.expiresOn === null || item.expiresOn >= date);
}

export const COACH_EXPIRING_DAYS = 3;
const DAY_MS = 86_400_000;
const key = (name: string) => name.trim().toLocaleLowerCase();

/**
 * Recipes ranked by the pantry stock they use on a date: those using stock that expires within a
 * few days first, then by the share of ingredients in stock. Expired or empty stock does not count.
 */
export function coachPantryRecipes<Saved extends { entry: Recipe }>(
  recipes: Saved[],
  pantry: Pantry[],
  date: string,
) {
  const soon = new Date(Date.parse(date) + COACH_EXPIRING_DAYS * DAY_MS).toISOString().slice(0, 10);
  const stock = new Map<string, boolean>();
  for (const item of pantry) {
    if (!coachPantryAvailable(item, date)) continue;
    const expiring = item.expiresOn !== null && item.expiresOn <= soon;
    stock.set(key(item.name), stock.get(key(item.name)) || expiring);
  }
  return recipes
    .flatMap((recipe) => {
      const names = [...new Set(recipe.entry.items.map((item) => key(item.name)).filter(Boolean))];
      const held = names.filter((name) => stock.has(name));
      if (!held.length) return [];
      return [
        {
          recipe,
          inPantry: held.length,
          ingredients: names.length,
          expiringSoon: held.some((name) => stock.get(name)),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.expiringSoon) - Number(a.expiringSoon) ||
        b.inPantry / b.ingredients - a.inPantry / a.ingredients ||
        a.recipe.entry.name.localeCompare(b.recipe.entry.name),
    );
}
