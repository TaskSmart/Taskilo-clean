import { useLingui } from "@lingui/react/macro";
import type { CoachDrink, CoachEntry, CoachKind } from "@rakazo/contracts";
import type { CoachWorkout } from "@rakazo/core";
import { coachFoodSummary, coachWorkoutVolume, shownWeight } from "@rakazo/core";
import { useCoachUnits } from "./coach-units";
import { useCoachDrinks } from "./coach-wellness";

/** Pages that show their own list in place of the shared entries list. */
export const OWN_LIST_PAGES = new Set<CoachKind>([
  "run_session",
  "route",
  "meal_template",
  "shopping_trip",
]);

/** The one-line summary under an entry in a list. */
export function useEntrySummary(): (record: CoachEntry) => string {
  const { t } = useLingui();
  const drinks = useCoachDrinks();
  const shown = useCoachUnits();
  const drinkName = (drink: CoachDrink) =>
    drinks.find((option) => option.value === drink)?.label ?? drink;
  return (record) => {
    const { entry } = record;
    if (entry.kind === "water" && entry.drink && entry.drink !== "water")
      return t`${entry.ml} ml ${drinkName(entry.drink)}`;
    if (entry.kind === "recovery") {
      const ratings = [
        entry.energy === null ? null : t`Energy ${entry.energy}`,
        entry.soreness === null ? null : t`soreness ${entry.soreness}`,
        entry.stress === null ? null : t`stress ${entry.stress}`,
        entry.restingHeartRate === null ? null : t`${entry.restingHeartRate} bpm resting`,
      ].filter((part) => part !== null);
      return ratings.length ? ratings.join(", ") : entry.notes;
    }
    if (entry.kind === "recipe" || entry.kind === "food") {
      const { kcal } = coachFoodSummary(entry);
      const size =
        entry.kind === "food"
          ? entry.portion
          : entry.servings === 1
            ? t`1 serving`
            : t`${entry.servings} servings`;
      const energy =
        kcal && !kcal.missing
          ? entry.kind === "recipe"
            ? t`${kcal.kcal} kcal per serving`
            : t`${kcal.kcal} kcal`
          : undefined;
      return [size, energy].filter(Boolean).join(", ");
    }
    if (entry.kind === "distance") return shown.distance(entry.meters / 1000);
    return entrySummary(record);
  };
}

function entrySummary({ entry }: CoachEntry): string {
  switch (entry.kind) {
    case "plan":
      return entry.goal;
    case "workout":
      return `${entry.sets.filter((set) => set.done).length}/${entry.sets.length}`;
    case "meal":
    case "recipe":
      return entry.items.map((item) => item.name).join(", ");
    case "planned_meal":
      return "";
    case "food":
      return entry.portion;
    case "nutrition_target":
      return entry.kcal === null ? "" : `${entry.kcal} kcal`;
    case "water":
      return `${entry.ml} ml`;
    case "sleep":
      return `${Math.floor(entry.minutes / 60)} h ${entry.minutes % 60} min`;
    case "shopping_item":
    case "pantry_item":
      return [entry.quantity, entry.unit].filter((part) => part !== "").join(" ");
    case "cardio":
      return entry.notes;
    case "exercise":
      return entry.equipment;
    case "check_in":
      return entry.notes;
    case "active_energy":
      return `${entry.kcal} kcal`;
    default:
      return "";
  }
}

/** What each record kind's page is called, and its add action where the shared editor has one. */
export function useCoachKinds(): Record<CoachKind, { name: string; add: string | null }> {
  const { t } = useLingui();
  return {
    plan: { name: t`Training plan`, add: t`New plan` },
    workout: { name: t`Workouts`, add: t`Log workout` },
    meal: { name: t`Food entries`, add: t`Log a meal` },
    cardio: { name: t`Cardio`, add: t`Log cardio` },
    exercise: { name: t`Exercise library`, add: t`Create exercise` },
    check_in: { name: t`Check-ins`, add: t`New check-in` },
    steps: { name: t`Health & steps`, add: null },
    recipe: { name: t`Recipes`, add: t`New recipe` },
    planned_meal: { name: t`Meal plan`, add: null },
    shopping_item: { name: t`Shopping list`, add: t`Add item` },
    pantry_item: { name: t`Pantry`, add: t`Add item` },
    food: { name: t`Saved foods`, add: t`Add food` },
    nutrition_target: { name: t`Daily targets`, add: t`Set target` },
    water: { name: t`Water`, add: t`Add water` },
    sleep: { name: t`Sleep`, add: t`Add sleep` },
    recovery: { name: t`Recovery`, add: t`Log recovery` },
    run_session: { name: t`Scheduled runs`, add: null },
    route: { name: t`Saved routes`, add: null },
    meal_template: { name: t`Meal templates`, add: null },
    shopping_trip: { name: t`Shopping trips`, add: null },
    distance: { name: t`Distance`, add: null },
    active_energy: { name: t`Active energy`, add: null },
  };
}

export function WorkoutVolume({ entry }: { entry: CoachWorkout }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const volume = coachWorkoutVolume(entry);
  const detail =
    entry.status === "in_progress"
      ? t`In progress`
      : volume === null
        ? null
        : t`${Math.round(shownWeight(volume, shown.units))} ${shown.weightUnit} logged volume`;
  return detail ? <span className="text-body-sm text-muted-foreground">{detail}</span> : null;
}

export function Summary({
  label,
  value,
  onClick,
}: {
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="grid gap-1 rounded-lg border border-border bg-card p-3 text-start hover:bg-muted"
    >
      <span className="text-body-sm text-muted-foreground">{label}</span>
      <span className="text-body-lg font-medium tabular-nums">{value}</span>
    </button>
  );
}
