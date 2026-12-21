import type { CoachPayload } from "@rakazo/contracts";
import { coachClock, coachPlanRecipe } from "./coach.js";
import { scaleCoachItem } from "./substitution.js";

export type CoachMealTemplate = Extract<CoachPayload, { kind: "meal_template" }>;
type Meal = Extract<CoachPayload, { kind: "meal" }>;
type Recipe = Extract<CoachPayload, { kind: "recipe" }>;

/** A confirmed meal kept as it was eaten, or one serving of a recipe. */
export function coachTemplateFrom(entry: Meal | Recipe): CoachMealTemplate {
  const ratio = entry.kind === "recipe" ? 1 / entry.servings : 1;
  return {
    kind: "meal_template",
    name: entry.name,
    items: entry.items.map(({ name, portion, kcal, protein, carbs, fat }) =>
      scaleCoachItem({ name, portion, kcal, protein, carbs, fat }, ratio),
    ),
  };
}

/** A new meal to review from a template, scaled to the servings eaten. Nothing is saved yet. */
export function coachMealFromTemplate(
  template: CoachMealTemplate,
  servings = 1,
  time = coachClock(),
): Meal {
  return {
    kind: "meal",
    name: template.name,
    source: "manual",
    time,
    items: template.items.map((item) => scaleCoachItem(item, servings)),
  };
}

type Planned = Extract<CoachPayload, { kind: "planned_meal" }>;

export type CoachMenuMeal = { date: string; recipe: Omit<Recipe, "kind">; servings: number };

const key = (name: string) => name.trim().toLocaleLowerCase();

/** Each menu meal with the saved recipe of the same name it will use, or null for a new recipe. */
export function coachMenuMatches(meals: CoachMenuMeal[], saved: { id: string; entry: Recipe }[]) {
  // Show exactly the recipe that confirmation reuses, including repeated names in a draft.
  const first = new Map<string, CoachMenuMeal["recipe"]>();
  return meals.map((meal) => {
    const name = key(meal.recipe.name);
    const match = saved.find(({ entry }) => key(entry.name) === name);
    const recipe = match?.entry ?? first.get(name) ?? meal.recipe;
    first.set(name, recipe);
    return {
      ...meal,
      recipe: {
        name: recipe.name,
        items: recipe.items,
        servings: recipe.servings,
        instructions: recipe.instructions,
      },
      recipeId: match?.id ?? null,
    };
  });
}

/**
 * The records a confirmed menu saves: a recipe for each new name, once, and a planned meal per
 * meal on its date. Saved recipes are used as they are, so a menu never rewrites one.
 */
export function coachMenuRecords(
  meals: (CoachMenuMeal & { recipeId: string | null })[],
  saved: { id: string; entry: Recipe }[],
  newId: () => string,
) {
  const recipes: { id: string; entry: Recipe }[] = [];
  const planned: { date: string; entry: Planned }[] = [];
  for (const meal of meals) {
    const known =
      (meal.recipeId ? saved.find(({ id }) => id === meal.recipeId) : undefined) ??
      recipes.find(({ entry }) => key(entry.name) === key(meal.recipe.name));
    const recipe = known ?? { id: newId(), entry: { ...meal.recipe, kind: "recipe" as const } };
    if (!known) recipes.push(recipe);
    planned.push({
      date: meal.date,
      entry: { ...coachPlanRecipe(recipe.id, recipe.entry), servings: meal.servings },
    });
  }
  return { recipes, planned };
}

/** The recipe resized to make `servings`: every amount and known value scales, unknowns stay unknown. */
export function scaleCoachRecipe(recipe: Recipe, servings: number): Recipe {
  const ratio = servings / recipe.servings;
  return { ...recipe, servings, items: recipe.items.map((item) => scaleCoachItem(item, ratio)) };
}
