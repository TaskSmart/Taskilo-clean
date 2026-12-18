import { PROPOSE_COACH_MENU, PROPOSE_COACH_RECIPE } from "./coach-recipe.tool-definition.js";

/** Coach chat instructions for drafting recipes and menus, for the tools this run offers. */
export function coachRecipeInstructions(offered: ReadonlySet<string>): string[] {
  return [
    offered.has(PROPOSE_COACH_RECIPE)
      ? "When someone asks for a recipe, call propose_coach_recipe so they can review and save it."
      : "",
    offered.has(PROPOSE_COACH_MENU)
      ? "When someone asks for a menu or meal plan for one or more days, call propose_coach_menu with a recipe for each meal so they can review it."
      : "",
  ];
}
