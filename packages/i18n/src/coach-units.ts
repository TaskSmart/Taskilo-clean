import { t } from "@lingui/core/macro";
import type {
  CoachDeviceSource,
  CoachHealthMetric,
  CoachPayload,
  CoachUnits,
} from "@rakazo/contracts";
import {
  shownDistance,
  shownLength,
  shownWeight,
  storedDistance,
  storedLength,
  storedWeight,
} from "@rakazo/core";

const fieldValue = (value: number) => Math.round(value * 100) / 100;
const number = (value: number, digits: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);

/**
 * Weights, distances and body measurements as the owner reads and types them. Records keep
 * kilograms, kilometers and centimeters; a metric field shows the stored value as it is.
 */
export function coachUnitText(units: CoachUnits) {
  const imperial = units === "imperial";
  const weightUnit = imperial ? t`lb` : t`kg`;
  const distanceUnit = imperial ? t`mi` : t`km`;
  const lengthUnit = imperial ? t`in` : t`cm`;
  const field = (shown: (value: number, units: CoachUnits) => number) => (value: number) =>
    imperial ? fieldValue(shown(value, units)) : value;
  const store = (stored: (value: number, units: CoachUnits) => number) => (value: number | null) =>
    value === null ? null : stored(value, units);
  return {
    units,
    weightUnit,
    distanceUnit,
    lengthUnit,
    weight: (kilograms: number) => t`${number(shownWeight(kilograms, units), 1)} ${weightUnit}`,
    distance: (kilometers: number) =>
      t`${number(shownDistance(kilometers, units), 2)} ${distanceUnit}`,
    length: (centimeters: number) => t`${number(shownLength(centimeters, units), 1)} ${lengthUnit}`,
    /** A stored value as a field shows it. */
    weightField: field(shownWeight),
    distanceField: field(shownDistance),
    lengthField: field(shownLength),
    /** A field's value as stored. */
    storeWeight: store(storedWeight),
    storeDistance: store(storedDistance),
    storeLength: store(storedLength),
  };
}

export type CoachUnitText = ReturnType<typeof coachUnitText>;

export function coachHealthMetricLabel(metric: CoachHealthMetric): string {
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

export function coachHealthValueText(
  metric: CoachHealthMetric,
  value: number,
  shown: CoachUnitText,
): string {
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

export function coachDurationText(minutes: number) {
  const seconds = Math.round(minutes * 60);
  if (seconds < 60) return t`${seconds} sec`;
  const whole = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? t`${whole} min ${rest} sec` : t`${whole} min`;
}

export function coachCardioDetail(
  entry: Extract<CoachPayload, { kind: "cardio" }>,
  shown: CoachUnitText,
) {
  const labels: string[] = [];
  if (entry.minutes > 0) labels.push(coachDurationText(entry.minutes));
  if (entry.reps) labels.push(t`${entry.reps} reps`);
  if (entry.kilometers !== null) {
    labels.push(shown.distance(entry.kilometers));
    if (entry.kilometers > 0 && entry.minutes > 0 && entry.exerciseId !== "cycle") {
      const seconds = Math.round(
        (entry.minutes * 60) / shownDistance(entry.kilometers, shown.units),
      );
      const pace = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      labels.push(t`${pace} /${shown.distanceUnit}`);
    }
  }
  if (entry.energy)
    labels.push(
      entry.energy.source === "manual"
        ? t`${entry.energy.kcal} kcal`
        : t`~${entry.energy.kcal} kcal`,
    );
  return labels.join(" · ");
}
