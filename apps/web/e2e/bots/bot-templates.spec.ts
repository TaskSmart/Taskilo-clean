import { expect, test } from "@playwright/test";
import type { Routine } from "@rakazo/contracts";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("a bot template previews what it adds, then creates a bot with a paused routine", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signup(page, `templates-${Date.now()}@rakazo.test`, "password12", "Template Test");
  await completeOnboarding(page);

  await page.getByRole("button", { name: "Connect apps", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Integrations", exact: true })
    .getByTestId("open-bot-templates")
    .click();
  const dialog = page.getByRole("dialog", { name: "Bot templates", exact: true });
  const cards = dialog.getByTestId("bot-template-card");
  await expect(cards).toHaveCount(5);
  const briefing = dialog.getByRole("button", { name: "Morning briefing", exact: true });
  await expect(briefing).toHaveAccessibleDescription("Your day at a glance, every weekday morning");
  await expect(briefing.getByText("Needs you", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Close bot templates", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("searchbox", { name: "Search templates" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(briefing).toBeFocused();
  await captureScreenshot(page, testInfo, "bot-templates");

  await briefing.click();
  const detail = dialog.getByTestId("bot-template-detail");
  await expect(detail.getByRole("heading", { name: "Morning briefing" })).toBeVisible();
  await expect(detail.getByText("Needs you", { exact: true })).toBeVisible();
  await expect(detail.getByText("Skill", { exact: true })).toBeVisible();
  await expect(detail.getByText(/paused until you turn it on$/)).toBeVisible();
  await captureScreenshot(page, testInfo, "bot-template-detail");

  await detail.getByRole("button", { name: "Create bot", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/[^/?]+/);
  const botId = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByTestId("import-setup-card")).toBeVisible();
  await expect(page.getByTestId("import-setup-card")).toContainText("Morning briefing");
  const routines = await rpc<Routine[]>(page, "routines/list", { botId });
  expect(routines.map((routine) => [routine.name, routine.active])).toEqual([
    ["Morning briefing", false],
  ]);
  await captureScreenshot(page, testInfo, "bot-template-created");

  // Opening the template again offers the bot it made instead of a second one.
  await page.goto(`/app/${botId}?templates`);
  await dialog.getByRole("button", { name: "Morning briefing", exact: true }).click();
  await expect(detail.getByRole("button", { name: "Open", exact: true })).toBeVisible();
});

test("Coach opens from templates and keeps a confirmed meal after reload", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signup(page, `coach-${Date.now()}@rakazo.test`, "password12", "Coach Test");
  await completeOnboarding(page);
  await page.getByTestId("create-menu-trigger").click();
  await page.getByTestId("create-bot-templates").click();

  const templates = page.getByRole("dialog", { name: "Bot templates" });
  await templates.getByRole("searchbox", { name: "Search templates" }).fill("calories");
  await templates.getByRole("button", { name: "Coach", exact: true }).click();
  await templates.getByRole("button", { name: "Create Coach", exact: true }).click();

  const todayButton = page.getByRole("button", { name: "Today", exact: true });
  await todayButton.click();
  const today = page.getByRole("dialog", { name: "Today" });
  await today.getByRole("button", { name: /^Nutrition/ }).click();
  const nutrition = page.getByRole("dialog", { name: "Nutrition" });
  await nutrition.getByRole("button", { name: "Estimate from text or photo" }).click();
  const meals = page.getByTestId("coach-today");
  await expect(meals.getByLabel("Meal photo")).toBeVisible();
  await expect(meals.getByLabel("Describe the meal")).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-meal-estimate");
  await meals.getByRole("button", { name: "Use manual entry" }).click();
  await meals.getByLabel("Meal name").fill("Lunch");
  await meals.getByLabel("Food", { exact: true }).fill("Cooked lentils");
  await meals.getByLabel("Portion", { exact: true }).fill("1 cup");
  await meals.getByLabel("Calories (kcal)").fill("230");
  await meals.getByRole("button", { name: "Save", exact: true }).click();
  await expect(nutrition.getByRole("button", { name: /Lunch.*230 kcal/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-nutrition");
  await nutrition.getByRole("button", { name: "Food entries" }).click();
  await expect(meals.getByRole("button", { name: /Lunch/ })).toBeVisible();

  await meals.getByRole("button", { name: "Back", exact: true }).click();
  await expect(nutrition.getByRole("button", { name: "Recipes" })).toBeVisible();
  await page.reload();
  await todayButton.click();
  await expect(today.getByRole("button", { name: /Nutrition.*230 kcal/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-today");
  await page.emulateMedia({ colorScheme: "dark" });
  await captureScreenshot(page, testInfo, "coach-today-dark");
});

test("Coach uses saved preferences when building a training plan", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signup(page, `coach-preferences-${Date.now()}@rakazo.test`, "password12", "Coach Test");
  await completeOnboarding(page);
  await page.getByTestId("create-menu-trigger").click();
  await page.getByTestId("create-bot-templates").click();
  const templates = page.getByRole("dialog", { name: "Bot templates" });
  await templates.getByRole("button", { name: "Coach", exact: true }).click();
  await templates.getByRole("button", { name: "Create Coach", exact: true }).click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Coach preferences" }).click();
  const preferences = page.getByRole("dialog", { name: "Coach preferences" });
  await preferences.getByLabel("Goal (optional)").fill("Train consistently");
  await preferences.getByLabel("Equipment").fill("Dumbbells");
  await captureScreenshot(page, testInfo, "coach-preferences");
  await preferences.getByRole("button", { name: "Save preferences" }).click();

  await page.getByRole("button", { name: "Build your training plan" }).click();
  const builder = page.getByRole("dialog", { name: "Build a training plan" });
  await expect(builder.getByLabel("Equipment")).toHaveValue("Dumbbells");
  await builder.getByRole("button", { name: "Build manually" }).click();
  await expect(page.getByLabel("Goal")).toHaveValue("Train consistently");
});

test("Coach opens a completed workout from Progress and saves a correction", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signup(page, `coach-history-${Date.now()}@rakazo.test`, "password12", "Coach Test");
  await completeOnboarding(page);
  await page.getByTestId("create-menu-trigger").click();
  await page.getByTestId("create-bot-templates").click();
  const templates = page.getByRole("dialog", { name: "Bot templates" });
  await templates.getByRole("button", { name: "Coach", exact: true }).click();
  await templates.getByRole("button", { name: "Create Coach", exact: true }).click();
  const today = page.getByRole("button", { name: "Today", exact: true });
  await expect(today).toBeVisible();
  await rpc(page, "coach/save", {
    botId: activeBotId(page),
    id: crypto.randomUUID(),
    date: await page.evaluate(() => new Date().toLocaleDateString("sv-SE")),
    expectedRevision: 0,
    entry: {
      kind: "workout",
      name: "Full body A",
      status: "complete",
      sets: [{ exerciseId: "squat", exerciseName: "Squat", reps: 8, kg: 20, done: true }],
    },
  });
  await today.click();
  await page
    .getByRole("dialog", { name: "Today" })
    .getByRole("button", { name: "Progress" })
    .click();
  const progress = page.getByRole("dialog", { name: "Progress" });
  await progress.getByRole("button", { name: "28 days" }).click();
  const history = progress.locator("details").filter({ hasText: "Workout history" });
  await history.locator("summary").click();
  await history.getByRole("button", { name: /Full body A/ }).click();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByLabel("Workout name").fill("Full body strength");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await history.locator("summary").click();
  await expect(history.getByRole("button", { name: /Full body strength/ })).toBeVisible();
  await captureScreenshot(page, testInfo, "coach-progress");
});
