import type { CoachEntry, CoachPayload, RpcOutput } from "@rakazo/contracts";
import { addCoachFood, coachClock, coachMealFromPlan, coachPlanRecipe } from "./coach.js";
import { coachItemTotals } from "./substitution.js";

/** Link only by record id. Two meals may legitimately have the same name. */
export function coachDayMeals(log: CoachEntry[], plans: CoachEntry[]) {
  const logged = log
    .flatMap((record) => (record.entry.kind === "meal" ? [{ record, meal: record.entry }] : []))
    .sort(
      (a, b) =>
        (a.meal.time ?? "99:99").localeCompare(b.meal.time ?? "99:99") ||
        a.meal.name.localeCompare(b.meal.name),
    );
  const eaten = new Set(logged.map(({ meal }) => meal.plannedMealId));
  const planned = plans.flatMap((record) => {
    const plan = record.entry;
    if (plan.kind !== "planned_meal" || plan.loggedMealId || eaten.has(record.id)) return [];
    return [{ record, plan, meal: coachMealFromPlan(plan) }];
  });
  return { logged, planned };
}

export function coachServingKcal(
  items: Parameters<typeof coachItemTotals>[0],
  yieldCount = 1,
  servings = 1,
) {
  const { value, missing } = coachItemTotals(items).kcal;
  return value === null || yieldCount <= 0 || servings <= 0
    ? null
    : { kcal: Math.round((value * servings) / yieldCount), missing };
}

/** Group drafts by calendar day, retaining original indices for edits and the original save order. */
export function coachMenuDays<T extends { date: string }>(meals: T[]) {
  const groups = new Map<string, { meal: T; index: number }[]>();
  meals.forEach((meal, index) => {
    const rows = groups.get(meal.date) ?? [];
    rows.push({ meal, index });
    groups.set(meal.date, rows);
  });
  return Array.from(groups, ([date, rows]) => ({ date, rows })).sort((a, b) =>
    a.date.localeCompare(b.date),
  );
}

export function coachMenuDate(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale || undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

type Food = Extract<CoachPayload, { kind: "food" | "meal" | "recipe" }>;

/** A fresh draft never inherits the original diary entry's link to a planned meal. */
export function coachMealForReview(
  id: string,
  entry: Food,
): Extract<CoachPayload, { kind: "meal" }> {
  if (entry.kind === "recipe") return coachMealFromPlan(coachPlanRecipe(id, entry));
  return {
    kind: "meal",
    name: entry.name,
    time: coachClock(),
    source: entry.kind === "meal" ? entry.source : "manual",
    items:
      entry.kind === "meal"
        ? entry.items.map((item) => ({ ...item }))
        : addCoachFood([], id, entry),
  };
}

/** A recipe's nutrition is for one serving. Ingredient quantities describe the whole recipe. */
export function coachFoodSummary(entry: Food) {
  const items = entry.kind === "food" ? [entry] : entry.items;
  const servings = entry.kind === "recipe" ? entry.servings : 1;
  const { protein, carbs, fat } = coachItemTotals(items);
  const portion = ({ value, missing }: typeof protein) =>
    value === null || missing ? null : Math.round((value * 10) / servings) / 10;
  return {
    kcal: coachServingKcal(items, servings),
    protein: portion(protein),
    carbs: portion(carbs),
    fat: portion(fat),
  };
}

/** Calendar dates stay on the same day through clock changes and travel. */
export function coachDiaryWeek(date: string, locale: string) {
  const anchor = new Date(`${date}T12:00:00Z`);
  const offset = (anchor.getUTCDay() + 6) % 7;
  const format = new Intl.DateTimeFormat(locale || undefined, {
    weekday: "short",
    timeZone: "UTC",
  });
  const shift = (n: number) => {
    const day = new Date(anchor);
    day.setUTCDate(day.getUTCDate() + n);
    return day;
  };
  const iso = (day: Date) => day.toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = shift(i - offset);
    return {
      date: iso(day),
      label: format.format(day),
      number: day.getUTCDate(),
      full: coachMenuDate(iso(day), locale),
    };
  });
  return { days, previous: iso(shift(-7)), next: iso(shift(7)), through: iso(shift(6 - offset)) };
}

export function coachNutritionReport(days: RpcOutput<"coach/progress">["days"]) {
  function summarize(read: (day: (typeof days)[number]) => number | null | undefined) {
    const values = days.map(read).filter((value): value is number => value != null);
    const total = values.reduce((sum, value) => sum + value, 0);
    return {
      days: values.length,
      total: values.length ? Math.round(total) : null,
      average: values.length ? Math.round(total / values.length) : null,
    };
  }
  return {
    kcal: summarize((day) => (day.knownItems ? day.kcal : null)),
    protein: summarize((day) => day.macros?.protein),
    carbs: summarize((day) => day.macros?.carbs),
    fat: summarize((day) => day.macros?.fat),
    water: summarize((day) => day.waterMl || null),
    partial: days.some((day) => day.unreadableMeals || day.unknownItems || day.macros?.partial),
    estimated: days.some((day) => day.includesEstimates || day.macros?.includesEstimates),
  };
}
