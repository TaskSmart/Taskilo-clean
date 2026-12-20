import { useLingui } from "@lingui/react/macro";
import type { CoachPayload } from "@rakazo/contracts";
import { coachFoodSummary, coachWorkoutVolume, shownWeight } from "@rakazo/core";
import { coachCheckInDetail } from "./health-labels";
import { useCoachUnits } from "./units";

export function useRecordDetail() {
  const { t } = useLingui();
  const shown = useCoachUnits();
  return (entry: CoachPayload) => {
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
    const volume = entry.kind === "workout" ? coachWorkoutVolume(entry) : null;
    const detail =
      entry.kind === "workout"
        ? entry.status === "in_progress"
          ? t`In progress`
          : volume === null
            ? undefined
            : t`${Math.round(shownWeight(volume, shown.units))} ${shown.weightUnit} logged volume`
        : entry.kind === "steps"
          ? t`${entry.steps} steps`
          : entry.kind === "cardio"
            ? entry.reps
              ? t`${entry.reps} reps`
              : entry.minutes < 1
                ? t`${Math.round(entry.minutes * 60)} sec`
                : t`${Math.round(entry.minutes)} min`
            : entry.kind === "check_in"
              ? coachCheckInDetail(entry, shown)
              : undefined;

    return detail;
  };
}
