import { t } from "@lingui/core/macro";
import type { CoachMeasurement, CoachPayload } from "@rakazo/contracts";
import { shownLength, shownWeight } from "@rakazo/core";
import type { CoachUnitText } from "@rakazo/i18n/coach-units";

export {
  coachHealthMetricLabel,
  coachHealthSourceLabel,
  coachHealthValueText,
} from "@rakazo/i18n/coach-units";

/** A recorded activity's name, saved with the imported workout in the user's language. */
export function coachHealthActivityName(activity: string) {
  switch (activity) {
    case "running":
      return t`Running`;
    case "walking":
      return t`Walking`;
    case "cycling":
      return t`Cycling`;
    case "swimming":
      return t`Swimming`;
    case "hiking":
      return t`Hiking`;
    case "strength":
      return t`Strength training`;
    case "yoga":
      return t`Yoga`;
    case "intervals":
      return t`Interval training`;
    case "rowing":
      return t`Rowing`;
    case "elliptical":
      return t`Elliptical`;
    default:
      return t`Workout`;
  }
}

export function coachMeasurementLabel(measurement: CoachMeasurement) {
  switch (measurement) {
    case "weight":
      return t`Weight`;
    case "body_fat":
      return t`Body fat`;
    case "waist":
      return t`Waist`;
    case "hip":
      return t`Hips`;
    case "chest":
      return t`Chest`;
    case "arm":
      return t`Upper arm`;
    case "thigh":
      return t`Thigh`;
    case "neck":
      return t`Neck`;
  }
}

/** A measurement with its unit; `signed` shows a change with its sign. */
export function coachMeasurementText(
  measurement: CoachMeasurement,
  value: number,
  shown: CoachUnitText,
  signed = false,
) {
  const format = (of: number) =>
    new Intl.NumberFormat(undefined, {
      maximumFractionDigits: 1,
      signDisplay: signed ? "exceptZero" : "auto",
    }).format(of);
  return measurement === "weight"
    ? t`${format(shownWeight(value, shown.units))} ${shown.weightUnit}`
    : measurement === "body_fat"
      ? t`${format(value)}%`
      : t`${format(shownLength(value, shown.units))} ${shown.lengthUnit}`;
}

/** The first value a check-in holds, for a one-line list detail. */
export function coachCheckInDetail(
  entry: Extract<CoachPayload, { kind: "check_in" }>,
  shown: CoachUnitText,
) {
  if (entry.weightKg !== null) return shown.weight(entry.weightKg);
  if (entry.bodyFatPercent != null) return t`${entry.bodyFatPercent}% body fat`;
  if (entry.waistCm != null) return t`${shown.length(entry.waistCm)} waist`;
  return undefined;
}
