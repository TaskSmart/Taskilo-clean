import { t } from "@lingui/core/macro";
import type { CoachUnits } from "@rakazo/contracts";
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
