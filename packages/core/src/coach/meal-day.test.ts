import { expect, it } from "vitest";
import {
  coachDayMeals,
  coachDiaryWeek,
  coachFoodSummary,
  coachMealForReview,
  coachMenuDays,
  coachNutritionReport,
} from "./meal-day.js";

const date = "2026-12-01";
const rice = { name: "Rice", portion: "200 g", kcal: 300, protein: 6, carbs: null, fat: null };
const base = { date, revision: 1 };
const plan = {
  kind: "planned_meal" as const,
  recipeId: "recipe",
  recipeServings: 4,
  servings: 2,
  prepared: false,
  items: [rice],
  name: "Rice",
};

it("keeps the remaining serving of a repeated meal separate from the diary", () => {
  const { planned, logged } = coachDayMeals(
    [
      {
        ...base,
        id: "log",
        entry: {
          kind: "meal",
          name: "Rice",
          source: "manual",
          items: [rice],
          plannedMealId: "lunch",
        },
      },
    ],
    ["lunch", "dinner"].map((id) => ({ ...base, id, entry: plan })),
  );
  expect(logged.map((row) => row.record.id)).toEqual(["log"]);
  expect(planned.map((row) => [row.record.id, row.meal.items[0]?.kcal])).toEqual([["dinner", 150]]);
});

it("keeps original edit positions when grouping a menu chronologically", () => {
  const days = coachMenuDays([{ date: "2026-12-03" }, { date }, { date: "2026-12-03" }]);
  expect(days.map((day) => day.rows.map((row) => row.index))).toEqual([[1], [0, 2]]);
});

it("reports a partial per-serving estimate without presenting incomplete macros as totals", () => {
  expect(
    coachFoodSummary({
      kind: "recipe",
      name: "Bowl",
      instructions: "",
      servings: 2,
      items: [rice, { ...rice, name: "Sauce", kcal: null, protein: null }],
    }),
  ).toEqual({ kcal: { kcal: 150, missing: 1 }, protein: null, carbs: null, fat: null });
});

it("reuses an estimated meal without claiming its original plan a second time", () => {
  const draft = coachMealForReview("old", {
    kind: "meal",
    name: "Bowl",
    source: "photo_estimate",
    items: [rice],
    plannedMealId: "old-plan",
  });
  expect(draft).toMatchObject({ source: "photo_estimate", items: [rice] });
  expect(draft.plannedMealId).toBeUndefined();
});
it("drafts only one serving from the cookbook", () => {
  const draft = coachMealForReview("recipe", {
    kind: "recipe",
    name: "Rice",
    instructions: "",
    servings: 4,
    items: [rice],
  });
  expect(draft.items[0]).toMatchObject({ portion: "50 g", kcal: 75, protein: 1.5, carbs: null });
});

it("diary weeks cross the year and keep the selected weekday", () => {
  const week = coachDiaryWeek("2027-01-03", "en");
  expect(week.days[0]?.date).toBe("2026-12-28");
  expect([week.through, week.previous, week.next]).toEqual([
    "2027-01-03",
    "2026-12-27",
    "2027-01-10",
  ]);
});
it("weekly means include logged zeroes but skip missing measurements", () => {
  const day = {
    date: "2026-01-01",
    kcal: 0,
    knownItems: 1,
    unknownItems: 0,
    meals: 1,
    completedWorkouts: 0,
    cardioMinutes: 0,
    steps: null,
    stepSource: null,
    weightKg: null,
  };
  const report = coachNutritionReport([
    day,
    { ...day, kcal: 110, waterMl: 400, includesEstimates: true },
    { ...day, knownItems: 0, unknownItems: 1 },
  ]);
  expect(report.kcal).toEqual({ days: 2, total: 110, average: 55 });
  expect(report.water.average).toBe(400);
  expect(report.protein.average).toBeNull();
  expect(report.partial && report.estimated).toBe(true);
});
