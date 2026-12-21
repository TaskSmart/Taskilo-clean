import { describe, expect, it } from "vitest";
import {
  addCoachFood,
  coachGroceryAmount,
  coachWorkoutVolume,
  editCoachMealItem,
  emptyCoachMealItem,
  matchesCoachTemplate,
  newCoachFood,
  newCoachSet,
  setCoachWorkoutCompletion,
} from "./coach.js";
import { coachMealWindow, coachQuietAt } from "./reminders.js";
import { coachRouteDrawing } from "./run-route.js";

it("keeps quiet hours that cross midnight on the owner's clock", () => {
  const quiet = { start: "22:00", end: "07:00" };
  expect(coachQuietAt(quiet, "Asia/Dubai", new Date("2026-12-10T19:30:00Z"))).toBe(true);
  expect(coachQuietAt(quiet, "Asia/Dubai", new Date("2026-12-10T02:30:00Z"))).toBe(true);
  expect(coachQuietAt(quiet, "Asia/Dubai", new Date("2026-12-10T03:30:00Z"))).toBe(false);
});

it("opens the meal window on the check-in's local day", () => {
  const window = coachMealWindow("11:00", new Date("2026-12-10T20:30:00Z"), "America/New_York");
  expect(window).toEqual({
    date: "2026-12-10",
    from: new Date("2026-12-10T16:00:00Z"),
    to: new Date("2026-12-10T20:30:00Z"),
  });
});

describe("Coach workout volume", () => {
  const set = { ...newCoachSet("push-up", "Push-up"), reps: 10, done: true };

  it("preserves a missing load in a completed set", () => {
    expect(
      coachWorkoutVolume({ kind: "workout", name: "Push-ups", status: "complete", sets: [set] }),
    ).toBeNull();
  });

  it("counts a recorded zero load", () => {
    expect(
      coachWorkoutVolume({
        kind: "workout",
        name: "Push-ups",
        status: "complete",
        sets: [{ ...set, kg: 0 }],
      }),
    ).toBe(0);
  });
});

it("fits a short straight run to the width of the route preview", () => {
  const start = { latitude: 16, longitude: 32, timestamp: 1000, startsSegment: true };
  expect(
    coachRouteDrawing(
      [start, { ...start, longitude: 32.0001, timestamp: 3000, startsSegment: false }],
      320,
      180,
    ),
  ).toEqual([
    [
      { x: 12, y: 90 },
      { x: 308, y: 90 },
    ],
  ]);
});

it("checkpoints a completed set with its planned rest deadline", () => {
  const set = { ...newCoachSet("push-up", "Push-up"), reps: 8, restSeconds: 60 };
  const workout = {
    kind: "workout",
    name: "Push-ups",
    status: "in_progress",
    sets: [set],
  } as const;
  const completed = setCoachWorkoutCompletion({ ...workout, sets: [set] }, 0, true, 1000);
  expect(completed).toMatchObject({ restUntil: 61_000, sets: [{ done: true, reps: 8 }] });
});

describe("Coach saved foods in a meal", () => {
  const oats = { ...newCoachFood("Oats"), portion: "40 g", kcal: 150 };

  it("replaces the blank item a new meal starts with, and adds after real ones", () => {
    const first = addCoachFood([emptyCoachMealItem()], "food-1", oats);
    expect(first).toEqual([expect.objectContaining({ name: "Oats", kcal: 150, foodId: "food-1" })]);
    expect(addCoachFood(first, "food-1", oats)).toHaveLength(2);
  });

  it("drops the food source once the item is edited by hand", () => {
    const [item] = addCoachFood([emptyCoachMealItem()], "food-1", oats);
    expect(editCoachMealItem(item!, { kcal: 200 })).not.toHaveProperty("foodId");
  });

  it("prefills a new food with a searched barcode, or else the searched name", () => {
    expect(newCoachFood(" 40 000000-000017 ")).toMatchObject({
      name: "",
      barcode: "40000000000017",
    });
    expect(newCoachFood("Oat bar")).toMatchObject({ name: "Oat bar" });
  });
});

it("reads a shopping amount from a portion, or one of the item when it cannot", () => {
  expect(coachGroceryAmount("200 g")).toEqual({ quantity: 200, unit: "g" });
  expect(coachGroceryAmount("1,5 l")).toEqual({ quantity: 1.5, unit: "l" });
  expect(coachGroceryAmount("2")).toEqual({ quantity: 2, unit: "" });
  expect(coachGroceryAmount("a pinch")).toEqual({ quantity: 1, unit: "" });
  expect(coachGroceryAmount("0 g")).toEqual({ quantity: 1, unit: "" });
});

describe("matchesCoachTemplate", () => {
  const translated = "Fitness, Training, Ernährung, Mahlzeit, Laufen";

  it("finds Coach by a word that starts a translated or English intent", () => {
    expect(matchesCoachTemplate("coach", "ernähr", translated)).toBe(true);
    expect(matchesCoachTemplate("coach", "workout", translated)).toBe(true);
  });

  it("finds Coach when one word of a longer search names an intent", () => {
    expect(matchesCoachTemplate("coach", "meal planner for the week", translated)).toBe(true);
  });

  it("matches nothing for other templates, empty or one-letter searches, or unrelated words", () => {
    expect(matchesCoachTemplate("inbox-helper", "fitness", translated)).toBe(false);
    expect(matchesCoachTemplate("coach", "  ", translated)).toBe(false);
    expect(matchesCoachTemplate("coach", "f", translated)).toBe(false);
    expect(matchesCoachTemplate("coach", "invoice reminders", translated)).toBe(false);
  });
});
