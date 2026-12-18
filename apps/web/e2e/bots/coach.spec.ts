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
  await today.getByRole("button", { name: "Health & steps", exact: true }).click();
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

test("Coach lets users review a recipe portion before logging the planned meal", async ({
  page,
}, testInfo) => {
  const { today } = await openCoach(page);
  await today.getByRole("button", { name: "Nutrition", exact: true }).click();
  const nutrition = page.getByRole("dialog", { name: "Nutrition", exact: true });
  await expect(nutrition.getByRole("button", { name: "Shopping list" })).toBeVisible();
  await expect(nutrition.getByRole("button", { name: "Pantry" })).toBeVisible();
  await nutrition.getByRole("button", { name: "Recipes", exact: true }).click();
  const recipes = page.getByRole("dialog", { name: "Recipes", exact: true });
  await recipes.getByRole("button", { name: "New recipe" }).click();
  const recipe = page.getByRole("dialog", { name: "Recipe", exact: true });
  await recipe.getByLabel("Recipe name").fill("Lentil soup");
  await recipe.getByLabel("Servings in recipe").fill("4");
  await recipe.getByLabel("Ingredient", { exact: true }).fill("Lentils");
  await recipe.getByLabel("Amount for recipe").fill("400 g");
  await recipe.getByLabel("Calories (kcal)").fill("640");
  await recipe.getByRole("button", { name: "Save", exact: true }).click();
  await recipes.getByRole("button", { name: /Lentil soup/ }).click();
  await recipe.getByRole("button", { name: "Plan a meal" }).click();
  const plan = page.getByRole("dialog", { name: "Planned meal", exact: true });
  await plan.getByLabel("Servings to eat").fill("1.5");
  await plan.getByRole("button", { name: "Save", exact: true }).click();
  const planning = page.getByRole("dialog", { name: "Meal plan", exact: true });
  await planning.getByRole("button", { name: /Lentil soup.*Planned/ }).click();
  await plan.getByRole("button", { name: "Review and log meal" }).click();
  const review = page.getByRole("dialog", { name: "Review meal", exact: true });
  await expect(review.getByLabel("Calories (kcal)")).toHaveValue("240");
  await captureScreenshot(page, testInfo, "coach-meal-review");
  await review.getByRole("button", { name: "Confirm and log" }).click();
  await expect(planning.getByRole("button", { name: /Lentil soup.*Logged/ })).toBeVisible();
});
