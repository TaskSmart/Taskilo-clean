import { useLingui } from "@lingui/react/macro";
import type { CoachKind } from "@rakazo/contracts";

/** Kinds whose page shows its own list in place of the shared history. */
export const COACH_OWN_LIST_KINDS = new Set<CoachKind>([
  "run_session",
  "route",
  "meal_template",
  "shopping_trip",
]);

/** What each Coach record kind is called as a page or list title. */
export function useCoachKindNames(): Record<CoachKind, string> {
  const { t } = useLingui();
  return {
    plan: t`Training plan`,
    workout: t`Workouts`,
    meal: t`Food entries`,
    cardio: t`Cardio`,
    exercise: t`Exercise library`,
    check_in: t`Check-ins`,
    steps: t`Health & steps`,
    recipe: t`Recipes`,
    planned_meal: t`Meal plan`,
    shopping_item: t`Shopping list`,
    pantry_item: t`Pantry`,
    food: t`Saved foods`,
    nutrition_target: t`Daily targets`,
    water: t`Water`,
    sleep: t`Sleep`,
    recovery: t`Recovery`,
    run_session: t`Scheduled runs`,
    route: t`Saved routes`,
    meal_template: t`Meal templates`,
    shopping_trip: t`Shopping trips`,
    distance: t`Distance`,
    active_energy: t`Active energy`,
  };
}

/** The row that starts a new record on a kind's page, for kinds added through the editor. */
export function useCoachAddLabels(): Partial<Record<CoachKind, string>> {
  const { t } = useLingui();
  return {
    meal: t`Log a meal`,
    recipe: t`New recipe`,
    shopping_item: t`Add item`,
    pantry_item: t`Add item`,
    food: t`Add food`,
    nutrition_target: t`Set target`,
    check_in: t`New check-in`,
    water: t`Add water`,
    sleep: t`Add sleep`,
    recovery: t`Log recovery`,
    exercise: t`Create exercise`,
    cardio: t`Log cardio`,
  };
}
