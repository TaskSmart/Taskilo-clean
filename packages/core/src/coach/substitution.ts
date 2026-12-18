import type { CoachPayload } from "@rakazo/contracts";

type Food = Extract<CoachPayload, { kind: "food" }>;
type Item = Extract<CoachPayload, { kind: "meal" }>["items"][number];
type Nutrient = "kcal" | "protein" | "carbs" | "fat";

export const COACH_NUTRIENTS = ["kcal", "protein", "carbs", "fat"] as const satisfies Nutrient[];

/** Each unit's dimension and size in that dimension's base unit (grams, millilitres, pieces). */
const UNITS: Record<string, { dimension: "mass" | "volume" | "count"; size: number }> = {
  mg: { dimension: "mass", size: 0.001 },
  g: { dimension: "mass", size: 1 },
  gram: { dimension: "mass", size: 1 },
  grams: { dimension: "mass", size: 1 },
  kg: { dimension: "mass", size: 1000 },
  oz: { dimension: "mass", size: 28.349523125 },
  lb: { dimension: "mass", size: 453.59237 },
  lbs: { dimension: "mass", size: 453.59237 },
  ml: { dimension: "volume", size: 1 },
  cl: { dimension: "volume", size: 10 },
  dl: { dimension: "volume", size: 100 },
  l: { dimension: "volume", size: 1000 },
  tsp: { dimension: "volume", size: 5 },
  tbsp: { dimension: "volume", size: 15 },
  cup: { dimension: "volume", size: 240 },
  cups: { dimension: "volume", size: 240 },
  "": { dimension: "count", size: 1 },
  pc: { dimension: "count", size: 1 },
  pcs: { dimension: "count", size: 1 },
  piece: { dimension: "count", size: 1 },
  pieces: { dimension: "count", size: 1 },
};

export type CoachAmount = { quantity: number; unit: string };

/** An amount read from text like "200 g", "1,5 l", "1/2 cup" or "2"; null when it has none. */
export function coachAmount(text: string): CoachAmount | null {
  const match = /^(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?\s*([^\d\s][^\d]{0,47})?$/u.exec(text.trim());
  if (!match) return null;
  const whole = Number(match[1]!.replace(",", "."));
  const quantity = match[2] ? whole / Number(match[2]) : whole;
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  return { quantity, unit: (match[3] ?? "").trim().toLocaleLowerCase() };
}

/** `from` expressed in `to`'s unit, or null when the units are unknown or measure different things. */
export function coachConvert(from: CoachAmount, toUnit: string): number | null {
  const source = UNITS[from.unit.trim().toLocaleLowerCase()];
  const target = UNITS[toUnit.trim().toLocaleLowerCase()];
  if (!source || !target || source.dimension !== target.dimension) {
    return from.unit.trim().toLocaleLowerCase() === toUnit.trim().toLocaleLowerCase()
      ? from.quantity
      : null;
  }
  return (from.quantity * source.size) / target.size;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** A portion's text scaled by a ratio: "200 g" × 0.5 is "100 g"; text without an amount is prefixed. */
export function scaleCoachPortion(portion: string, ratio: number): string {
  if (ratio === 1 || !portion.trim()) return portion;
  const amount = coachAmount(portion);
  const scaled = amount
    ? `${round(amount.quantity * ratio)}${amount.unit ? ` ${amount.unit}` : ""}`
    : `${round(ratio)} × ${portion.trim()}`;
  return scaled.slice(0, 120);
}

/** An item's known values scaled by a ratio. Unknown values stay unknown. */
export function scaleCoachItem<T extends Omit<Item, "foodId">>(item: T, ratio: number): T {
  const scale = (value: number | null) => (value === null ? null : round(value * ratio));
  return {
    ...item,
    portion: scaleCoachPortion(item.portion, ratio),
    kcal: scale(item.kcal),
    protein: scale(item.protein),
    carbs: scale(item.carbs),
    fat: scale(item.fat),
  };
}

/**
 * The ingredient replaced by a saved food. When both portions have amounts in comparable units the
 * food's values are scaled to the ingredient's amount; when the ingredient has no amount it takes
 * the food's portion and values. Otherwise the amount stays and the values become unknown.
 */
export function coachSubstituteFood(item: Item, foodId: string, food: Food): Item {
  const amount = coachAmount(item.portion);
  const per = coachAmount(food.portion);
  const values = { kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat };
  if (
    !item.portion.trim() ||
    (amount && per && amount.quantity === per.quantity && amount.unit === per.unit)
  )
    return { name: food.name, portion: food.portion, ...values, foodId };
  const converted = amount && per ? coachConvert(amount, per.unit) : null;
  const ratio = converted === null || !per ? null : converted / per.quantity;
  const scale = (value: number | null) =>
    value === null || ratio === null ? null : round(value * ratio);
  return {
    name: food.name,
    portion: item.portion,
    kcal: scale(food.kcal),
    protein: scale(food.protein),
    carbs: scale(food.carbs),
    fat: scale(food.fat),
  };
}

/** The ingredient replaced by a typed name: its amount stays and its values become unknown. */
export function coachSubstituteName(item: Item, name: string): Item {
  return {
    name: name.trim(),
    portion: item.portion,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
  };
}

/** Per nutrient, the sum of known values (null when none are known) and how many items lack one. */
export function coachItemTotals(items: readonly Omit<Item, "foodId">[]) {
  return Object.fromEntries(
    COACH_NUTRIENTS.map((nutrient) => {
      const known = items.flatMap((item) => (item[nutrient] === null ? [] : [item[nutrient]]));
      return [
        nutrient,
        {
          value: known.length ? round(known.reduce((sum, value) => sum + value, 0)) : null,
          missing: items.length - known.length,
        },
      ];
    }),
  ) as Record<Nutrient, { value: number | null; missing: number }>;
}
