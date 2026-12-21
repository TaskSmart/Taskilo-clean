import { useLingui } from "@lingui/react/macro";
import type { CoachPayload } from "@rakazo/contracts";

type Meal = Extract<CoachPayload, { kind: "meal" }>;

/** Where a meal's values came from, so an estimate never reads as a confirmed amount. */
export function useMealSourceLabel() {
  const { t } = useLingui();
  return (meal: Pick<Meal, "source" | "plannedMealId">) =>
    meal.source === "text_estimate"
      ? t`Estimated from text`
      : meal.source === "photo_estimate"
        ? t`Estimated from photo`
        : meal.source === "imported"
          ? t`Imported`
          : meal.plannedMealId
            ? t`From your meal plan`
            : t`Entered by you`;
}
