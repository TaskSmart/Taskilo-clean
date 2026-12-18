import { t } from "@lingui/core/macro";
import type {
  CoachDeviceSource,
  CoachHealthMetric,
  CoachMeasurement,
  CoachPayload,
} from "@rakazo/contracts";
import { shownLength, shownWeight } from "@rakazo/core";
import type { CoachUnitText } from "@rakazo/i18n/coach-units";

export function coachHealthMetricLabel(metric: CoachHealthMetric) {
  switch (metric) {
    case "steps":
      return t`Steps`;
    case "distance":
      return t`Distance`;
    case "active_energy":
      return t`Active energy`;
    case "workouts":
      return t`Workouts`;
    case "sleep":
      return t`Sleep`;
    case "weight":
      return t`Weight`;
    case "body_fat":
      return t`Body fat`;
    case "waist":
      return t`Waist`;
    case "hydration":
      return t`Drinks`;
    case "resting_heart_rate":
      return t`Resting heart rate`;
  }
}

/** The phone a value came from, as Coach labels imported values. */
export function coachHealthSourceLabel(source: CoachDeviceSource) {
  return source === "ios" ? t`iPhone` : t`Android phone`;
}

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

export function coachHealthValueText(
  metric: CoachHealthMetric,
  value: number,
  shown: CoachUnitText,
) {
  const number = (digits: number) =>
    new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);
  switch (metric) {
    case "steps":
      return number(0);
    case "distance":
      return shown.distance(value / 1000);
    case "active_energy":
      return t`${number(0)} kcal`;
    case "workouts":
      return t`${number(0)} min`;
    case "sleep":
      return t`${Math.floor(value / 60)} h ${Math.round(value % 60)} min`;
    case "weight":
      return shown.weight(value);
    case "body_fat":
      return t`${number(1)}%`;
    case "waist":
      return shown.length(value);
    case "hydration":
      return t`${number(0)} ml`;
    case "resting_heart_rate":
      return t`${number(0)} bpm`;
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
