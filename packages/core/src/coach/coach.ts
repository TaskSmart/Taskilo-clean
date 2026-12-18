import type {
  CoachEntry,
  CoachKind,
  CoachPayload,
  CoachPlanPreferences,
  RpcOutput,
} from "@rakazo/contracts";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { coachBarcodeDigits } from "./food-barcode.js";

export type CoachPlan = Extract<CoachPayload, { kind: "plan" }>;
export type CoachWorkout = Extract<CoachPayload, { kind: "workout" }>;
export type CoachMeal = Extract<CoachPayload, { kind: "meal" }>;
export type CoachRecipe = Extract<CoachPayload, { kind: "recipe" }>;
export type CoachPlannedMeal = Extract<CoachPayload, { kind: "planned_meal" }>;

const pad = (number: number) => String(number).padStart(2, "0");

export function coachDate(value = new Date()): string {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** The device's wall-clock time, HH:MM, as a new meal's editable starting time. */
export function coachClock(value = new Date()): string {
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

export function newCoachSet(
  exerciseId: string,
  exerciseName: string,
): CoachWorkout["sets"][number] {
  return { exerciseId, exerciseName, reps: 0, kg: null, done: false };
}

export function startCoachExercise(exerciseId: string, exerciseName: string): CoachWorkout {
  return {
    kind: "workout",
    name: exerciseName,
    status: "in_progress",
    sets: [newCoachSet(exerciseId, exerciseName)],
  };
}

export function coachRestRemaining(restUntil: number, now: number) {
  const seconds = Math.max(0, Math.ceil((restUntil - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function setCoachWorkoutCompletion(
  workout: CoachWorkout,
  index: number,
  done: boolean,
  now: number,
): CoachWorkout {
  const set = workout.sets[index];
  if (!set || (done && set.reps < 1 && set.seconds === undefined)) return workout;
  return {
    ...workout,
    sets: workout.sets.map((item, at) => (at === index ? { ...item, done } : item)),
    restUntil:
      workout.status === "in_progress" && done && set.restSeconds
        ? now + set.restSeconds * 1000
        : workout.restUntil,
  };
}

export function emptyCoachMealItem(): CoachMeal["items"][number] {
  return { name: "", portion: "", kcal: null, protein: null, carbs: null, fat: null };
}

export type CoachFood = Extract<CoachPayload, { kind: "food" }>;
type CoachMealItem = CoachMeal["items"][number];

/** Adds a saved food to a meal, in place of the blank item a new meal starts with. */
export function addCoachFood(items: CoachMealItem[], id: string, food: CoachFood): CoachMealItem[] {
  const { name, portion, kcal, protein, carbs, fat } = food;
  const item = { name, portion, kcal, protein, carbs, fat, foodId: id };
  const blank = (entry: CoachMealItem) =>
    !entry.name &&
    !entry.portion &&
    [entry.kcal, entry.protein, entry.carbs, entry.fat].every((value) => value === null);
  return items.length === 1 && blank(items[0]!) ? [item] : [...items, item];
}

/** An item changed by hand no longer holds its saved food's values. */
export function editCoachMealItem(
  item: CoachMealItem,
  patch: Partial<CoachMealItem>,
): CoachMealItem {
  const { foodId: _, ...edited } = { ...item, ...patch };
  return edited;
}

/** A new food prefilled from what was searched: the barcode, or the name. */
export function newCoachFood(query: string): CoachFood {
  const food: CoachFood = {
    kind: "food",
    name: "",
    portion: "",
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
  };
  const barcode = coachBarcodeDigits(query);
  return barcode ? { ...food, barcode } : { ...food, name: query.trim() };
}

/** A shopping amount read from a portion like "200 g" or "2", else one of the named item. */
export function coachGroceryAmount(portion: string): { quantity: number; unit: string } {
  const match = /^(\d+(?:[.,]\d+)?)\s*([^\d\s][^\d]{0,47})?$/u.exec(portion.trim());
  const quantity = match ? Number(match[1]!.replace(",", ".")) : 0;
  return quantity > 0 ? { quantity, unit: match?.[2]?.trim() ?? "" } : { quantity: 1, unit: "" };
}

export function coachPlanRecipe(id: string, recipe: CoachRecipe): CoachPlannedMeal {
  return {
    kind: "planned_meal",
    name: recipe.name,
    recipeId: id,
    recipeServings: recipe.servings,
    servings: 1,
    items: recipe.items,
    instructions: recipe.instructions,
    prepared: false,
  };
}

export function coachMealFromPlan(plan: CoachPlannedMeal): CoachMeal {
  const ratio = plan.servings / plan.recipeServings;
  const scale = (amount: number | null) =>
    amount === null ? null : Math.round(amount * ratio * 100) / 100;
  return {
    kind: "meal",
    name: plan.name,
    source: "manual",
    time: coachClock(),
    items: plan.items.map((item) => ({
      ...item,
      portion:
        ratio === 1 || !item.portion
          ? item.portion
          : `${plan.servings}/${plan.recipeServings} × ${item.portion}`.slice(0, 120),
      kcal: scale(item.kcal),
      protein: scale(item.protein),
      carbs: scale(item.carbs),
      fat: scale(item.fat),
    })),
  };
}

export function newCoachPlan(preferences?: CoachPlanPreferences): CoachPlan {
  const days = preferences?.days ?? 0;
  const minutes = preferences?.minutes ?? 0;
  return {
    kind: "plan",
    name: "",
    goal: preferences?.goal ?? "",
    equipment: preferences?.equipment ?? "",
    days: Array.from(
      { length: Number.isInteger(days) && days >= 1 && days <= 7 ? days : 1 },
      () => ({
        name: "",
        minutes: Number.isInteger(minutes) && minutes >= 10 && minutes <= 120 ? minutes : 0,
        exercises: [],
      }),
    ),
    active: false,
  };
}

/** The kinds the shared record editor opens empty; workstream kinds start in their own screens. */
const COACH_EDITOR_KINDS = [
  "plan",
  "meal",
  "recipe",
  "food",
  "nutrition_target",
  "water",
  "sleep",
  "shopping_item",
  "pantry_item",
  "cardio",
  "exercise",
  "workout",
  "check_in",
  "recovery",
] as const satisfies readonly CoachKind[];
export type CoachEditorKind = (typeof COACH_EDITOR_KINDS)[number];

export function isCoachEditorKind(kind: CoachKind): kind is CoachEditorKind {
  return (COACH_EDITOR_KINDS as readonly CoachKind[]).includes(kind);
}

export function newCoachEntry(kind: CoachEditorKind): CoachPayload {
  switch (kind) {
    case "plan":
      return newCoachPlan();
    case "meal":
      return {
        kind,
        name: "",
        source: "manual",
        time: coachClock(),
        items: [emptyCoachMealItem()],
      };
    case "recipe":
      return { kind, name: "", servings: 1, instructions: "", items: [emptyCoachMealItem()] };
    case "food":
      return newCoachFood("");
    case "nutrition_target":
      return { kind, kcal: null, protein: null, carbs: null, fat: null, waterMl: null };
    case "water":
      return { kind, ml: 250 };
    case "sleep":
      return { kind, minutes: 480, quality: null, notes: "" };
    case "shopping_item":
      return { kind, name: "", quantity: 1, unit: "", purchased: false };
    case "pantry_item":
      return { kind, name: "", quantity: 1, unit: "", expiresOn: null };
    case "cardio":
      return { kind, name: "", minutes: 0, kilometers: null, intervals: [], notes: "" };
    case "exercise":
      return { kind, name: "", equipment: "", instructions: "", category: "strength" };
    case "workout":
      return { kind, name: "", status: "in_progress", sets: [] };
    case "check_in":
      return { kind, weightKg: null, notes: "" };
    case "recovery":
      return {
        kind,
        energy: null,
        soreness: null,
        stress: null,
        restingHeartRate: null,
        notes: "",
      };
  }
}

export function coachEntryTitle(record: CoachEntry): string {
  return "name" in record.entry ? record.entry.name : record.date;
}

export function coachWorkoutVolume(workout: CoachWorkout) {
  let volume: number | null = null;
  for (const set of workout.sets) {
    if (!set.done || set.kg === null || set.warmup) continue;
    volume = (volume ?? 0) + set.kg * set.reps;
  }
  return volume;
}

export function coachTrainingTotals(progress: RpcOutput<"coach/progress">) {
  let workouts = 0;
  let cardioMinutes = 0;
  for (const day of progress.days) {
    workouts += day.completedWorkouts;
    cardioMinutes += day.cardioMinutes;
  }
  return { workouts, cardioMinutes };
}

/**
 * Calories averaged over the days with known calories, as a saved report shows them: a day with no
 * known calories is a gap, never a zero. Null when no day has any.
 */
export function coachCalorieAverage(progress: RpcOutput<"coach/progress">) {
  const logged = progress.days.filter((day) => day.knownItems > 0);
  if (!logged.length) return null;
  return {
    kcal: Math.round(logged.reduce((sum, day) => sum + day.kcal, 0) / logged.length),
    days: logged.length,
    estimated: logged.some((day) => day.includesEstimates),
    partial: progress.days.some((day) => day.unknownItems > 0),
  };
}

export function coachDaysWithEntries(progress: RpcOutput<"coach/progress">) {
  return progress.days.filter(
    (day) =>
      day.meals > 0 ||
      day.completedWorkouts > 0 ||
      day.cardioMinutes > 0 ||
      day.steps !== null ||
      day.weightKg !== null ||
      day.waistCm != null ||
      day.bodyFatPercent != null ||
      Boolean(day.waterMl) ||
      day.sleepMinutes != null,
  );
}

export function coachStepsTotal(progress: RpcOutput<"coach/progress">) {
  let steps: number | null = null;
  for (const day of progress.days) {
    if (day.steps !== null) steps = (steps ?? 0) + day.steps;
  }
  return steps;
}

export function coachWorkoutBuckets(progress: RpcOutput<"coach/progress">, days: 7 | 28) {
  const width = days / 7;
  return progress.days
    .filter((_, index) => index % width === 0)
    .map(({ date }, index) => ({
      date,
      value: progress.days
        .slice(index * width, (index + 1) * width)
        .reduce((sum, day) => sum + day.completedWorkouts, 0),
    }))
    .reverse();
}

/** Coach is also found by these English intents, so a translated list never hides it. */
const COACH_SEARCH_WORDS =
  "fitness, training, exercise, workout, nutrition, meal, food, calories, running, cardio, steps, health";

/**
 * True when a template search names an intent Coach serves. `keywords` is the client's
 * translated list; any word of the query that starts one of those or the English intents counts.
 */
export function matchesCoachTemplate(id: string, query: string, keywords: string) {
  if (id !== COACH_TEMPLATE_ID) return false;
  const words = `${keywords},${COACH_SEARCH_WORDS}`
    .toLocaleLowerCase()
    .split(/[\s,،、，]+/u)
    .filter(Boolean);
  return query
    .toLocaleLowerCase()
    .split(/\s+/u)
    .some((term) => term.length >= 2 && words.some((word) => word.startsWith(term)));
}
