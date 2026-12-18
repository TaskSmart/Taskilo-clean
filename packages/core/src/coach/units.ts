import type { CoachUnits } from "@rakazo/contracts";

const POUNDS_PER_KILOGRAM = 2.204_622_621_85;
const MILES_PER_KILOMETER = 0.621_371_192_237;
const CENTIMETERS_PER_INCH = 2.54;

/** A stored weight in kilograms, in the owner's units. */
export function shownWeight(kilograms: number, units: CoachUnits) {
  return units === "imperial" ? kilograms * POUNDS_PER_KILOGRAM : kilograms;
}

/** A weight typed in the owner's units, as kilograms to store. */
export function storedWeight(value: number, units: CoachUnits) {
  return units === "imperial" ? value / POUNDS_PER_KILOGRAM : value;
}

/** A stored distance in kilometers, in the owner's units. */
export function shownDistance(kilometers: number, units: CoachUnits) {
  return units === "imperial" ? kilometers * MILES_PER_KILOMETER : kilometers;
}

/** A distance typed in the owner's units, as kilometers to store. */
export function storedDistance(value: number, units: CoachUnits) {
  return units === "imperial" ? value / MILES_PER_KILOMETER : value;
}

/** A stored body measurement in centimeters, in the owner's units. */
export function shownLength(centimeters: number, units: CoachUnits) {
  return units === "imperial" ? centimeters / CENTIMETERS_PER_INCH : centimeters;
}

/** A body measurement typed in the owner's units, as centimeters to store. */
export function storedLength(value: number, units: CoachUnits) {
  return units === "imperial" ? value * CENTIMETERS_PER_INCH : value;
}
