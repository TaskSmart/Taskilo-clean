import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import type { BotTemplateListing, RpcOutput } from "@rakazo/contracts";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, rpc, signup } from "../helpers/helpers";

async function openCoach(page: Page) {
  await signup(page, `coach-${crypto.randomUUID()}@example.test`, "password12", "Coach fixture");
  await completeOnboarding(page);
  const templates = await rpc<BotTemplateListing[]>(page, "bots/templates", {});
  const template = templates.find(({ id }) => id === COACH_TEMPLATE_ID);
  if (!template) throw new Error("Coach template is unavailable");
  const { bot } = await rpc<RpcOutput<"bots/createFromTemplate">>(page, "bots/createFromTemplate", {
    templateId: template.id,
    version: template.version,
  });
  await page.goto(`/app/${bot.id}`);
  await page.getByRole("button", { name: "Today", exact: true }).click();
  const today = page.getByRole("dialog", { name: "Today", exact: true });
  return { today, botId: bot.id };
}

test("Coach shows readings imported while the health page is open", async ({ page }, testInfo) => {
  const { today, botId } = await openCoach(page);
  await today.getByRole("button", { name: /^Health & steps/ }).click();
  await expect(page.getByText("Import health data from Coach on your phone.")).toBeVisible();
  const date = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
  await rpc(page, "coach/health/import", {
    botId,
    source: "ios",
    date,
    readings: { waterMl: 750, restingHeartRate: 60 },
  });
  await expect(page.getByText("From iPhone", { exact: true })).toBeVisible();
  await expect(page.getByText("No entries yet.", { exact: true })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "coach-health");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "coach-health-dark");
  await expect(page.getByText("Drinks", { exact: true })).toBeVisible();
  await expect(page.getByText("750 ml", { exact: true })).toBeVisible();
  await expect(page.getByText("Resting heart rate", { exact: true })).toBeVisible();
  await expect(page.getByText("60 bpm", { exact: true })).toBeVisible();
  await rpc(page, "coach/health/import", {
    botId,
    source: "android",
    date,
    readings: { waterMl: 500 },
  });
  const android = page.locator("section").filter({ hasText: "From Android phone" });
  await expect(android.getByText("500 ml", { exact: true })).toBeVisible();
  await rpc(page, "coach/health/forget", { botId, source: "ios", metric: "hydration" });
  await expect(page.getByText("750 ml", { exact: true })).toHaveCount(0);
  await expect(android.getByText("500 ml", { exact: true })).toBeVisible();
});

test("Coach shows a range summary before opening report controls", async ({ page }, testInfo) => {
  const { today } = await openCoach(page);
  await today.getByRole("button", { name: /Progress/ }).click();
  const progress = page.getByRole("dialog", { name: "Progress", exact: true });
  await expect(progress.getByText("Completed workouts", { exact: true })).toBeVisible();
  await expect(progress.getByRole("button", { name: "Save report" })).toBeHidden();
  await captureScreenshot(page, testInfo, "coach-progress");
  await progress.getByText("Create report", { exact: true }).click();
  await expect(progress.getByRole("button", { name: "Save report" })).toBeVisible();
});

test("Coach lets users review a recipe portion before logging the planned meal", async ({
  page,
}, testInfo) => {
  const { today } = await openCoach(page);
  await today.getByRole("button", { name: /^Nutrition/ }).click();
  const nutrition = page.getByRole("dialog", { name: "Nutrition", exact: true });
  await expect(nutrition.getByRole("button", { name: "Log water" })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-nutrition");
  await nutrition.getByText("Groceries", { exact: true }).click();
  await expect(nutrition.getByRole("button", { name: "Shopping list" })).toBeVisible();
  await expect(nutrition.getByRole("button", { name: "Pantry" })).toBeVisible();
  await nutrition.getByRole("button", { name: "Recipes", exact: true }).click();
  const recipes = page.getByRole("dialog", { name: "Recipes", exact: true });
  await recipes.getByRole("button", { name: "Create with Coach" }).click();
  await expect(recipes.getByRole("button", { name: "Generate recipe" })).toBeDisabled();
  await recipes.getByLabel("Ingredients", { exact: true }).fill("Lentils, onions");
  await expect(recipes.getByRole("button", { name: "Generate recipe" })).toBeEnabled();
  await captureScreenshot(page, testInfo, "coach-recipe-builder");
  await recipes.getByRole("button", { name: "Browse recipes" }).click();
  await recipes.getByLabel("Dish, cuisine or ingredient").fill("Ethiopian");
  await expect(recipes.getByRole("button", { name: /Misir wot/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-recipe-library");
  await recipes.getByRole("button", { name: "Browse recipes" }).click();
  await recipes.getByRole("button", { name: "New recipe" }).click();
  const recipe = page.getByRole("dialog", { name: "Recipe", exact: true });
  await recipe.getByLabel("Recipe name").fill("Lentil soup");
  await recipe.getByLabel("Servings in recipe").fill("4");
  await recipe.getByLabel("Ingredient", { exact: true }).fill("Lentils");
  await recipe.getByLabel("Amount for recipe").fill("400 g");
  await recipe.getByLabel("Calories (kcal)").fill("640");
  await recipe.getByRole("button", { name: "Save", exact: true }).click();
  await recipes.getByRole("button", { name: /Lentil soup/ }).click();
  await expect(recipe.getByText("160 kcal", { exact: true })).toBeVisible();
  const lentils = recipe.getByRole("checkbox", { name: "Lentils" });
  await lentils.click();
  await expect(lentils).toBeChecked();
  await captureScreenshot(page, testInfo, "coach-recipe");
  await recipe.getByRole("button", { name: "Log one serving" }).click();
  const serving = page.getByRole("dialog", { name: "Meal", exact: true });
  await expect(serving.getByLabel("Meal name")).toHaveValue("Lentil soup");
  await serving.getByRole("button", { name: "Cancel", exact: true }).click();
  await recipes.getByRole("button", { name: /Lentil soup/ }).click();
  await recipe.getByRole("button", { name: "Plan a meal" }).click();
  const plan = page.getByRole("dialog", { name: "Planned meal", exact: true });
  await plan.getByLabel("Servings to eat").fill("1.5");
  await plan.getByRole("button", { name: "Save", exact: true }).click();
  const planning = page.getByRole("dialog", { name: "Meal plan", exact: true });
  await planning.getByRole("button", { name: /Lentil soup.*Planned/ }).click();
  await plan.getByRole("button", { name: "Review and log meal" }).click();
  const review = page.getByRole("dialog", { name: "Review meal", exact: true });
  await review.getByRole("button", { name: /Lentils/ }).click();
  await expect(review.getByLabel("Calories (kcal)")).toHaveValue("240");
  await captureScreenshot(page, testInfo, "coach-meal-review");
  await review.getByRole("button", { name: "Confirm and log" }).click();
  await expect(planning.getByRole("button", { name: /Lentil soup.*Logged/ })).toBeVisible();
});

test("Coach keeps the selected day through Nutrition and returns to today", async ({
  page,
}, testInfo) => {
  const { today } = await openCoach(page);
  const dialog = page.getByTestId("coach-today");
  await today.getByLabel("Date", { exact: true }).fill("2020-01-05");
  await dialog.getByRole("button", { name: /^Nutrition/ }).click();
  await expect(dialog.getByLabel("Day", { exact: true })).toHaveValue("2020-01-05");
  await dialog.getByRole("button", { name: "Previous week" }).click();
  await expect(dialog.getByLabel("Day", { exact: true })).toHaveValue("2019-12-29");
  await dialog.getByRole("button", { name: "Next week" }).click();
  await dialog.getByRole("button", { name: "Weekly report" }).click();
  await expect(dialog.getByRole("columnheader", { name: "Days logged" })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-weekly-report");
  await dialog.getByText("Groceries", { exact: true }).click();
  await dialog.getByText(/Shopping reminder/).click();
  await dialog.getByRole("button", { name: "Set reminder" }).click();
  await expect(
    dialog.locator("summary").filter({ hasText: /Shopping reminder.*Saturday/ }),
  ).toBeVisible();
  await dialog
    .locator("summary")
    .filter({ hasText: /Shopping reminder.*Saturday/ })
    .click();
  await captureScreenshot(page, testInfo, "coach-reminder");
  await dialog.getByRole("button", { name: "Turn off reminder" }).click();
  await expect(
    dialog.locator("summary").filter({ hasText: /Shopping reminder.*Off/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog.getByLabel("Date", { exact: true })).toHaveValue("2020-01-05");
  await dialog.getByRole("button", { name: "Today", exact: true }).click();
  await expect(today.getByLabel("Date", { exact: true })).toHaveValue(
    await page.evaluate(() => new Date().toLocaleDateString("sv-SE")),
  );
});

test("Coach shows saved cardio sessions by day and week", async ({ page }, testInfo) => {
  const { today, botId } = await openCoach(page);
  const date = await page.evaluate(() => new Date().toLocaleDateString("sv-SE"));
  await rpc(page, "coach/save", {
    botId,
    id: crypto.randomUUID(),
    expectedRevision: 0,
    date,
    entry: {
      kind: "cardio",
      name: "Morning run",
      minutes: 30,
      kilometers: 5,
      intervals: [],
      notes: "",
    },
  });
  await today.getByRole("button", { name: /^Cardio/ }).click();
  const cardio = page.getByRole("dialog", { name: "Cardio", exact: true });
  await expect(cardio.getByText("Morning run", { exact: true })).toBeVisible();
  await expect(cardio.getByText("30 min", { exact: true })).toBeVisible();
  await expect(cardio.getByRole("list", { name: "Cardio by day" })).toBeVisible();
  await cardio.getByText("28 days", { exact: true }).click();
  await expect(cardio.getByRole("list", { name: "Cardio by week" })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-cardio");
});
