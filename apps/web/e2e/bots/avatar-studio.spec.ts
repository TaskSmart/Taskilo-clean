import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openBotPanel, signup } from "../helpers/helpers";

test("bot settings open Avatar Studio on the Bot tab", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `avatar-studio-${stamp}@rakazo.test`, "password12", "Avatar Studio");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);

  await page.getByTestId("bot-settings-trigger").click();
  const settings = page.getByTestId("bot-settings");
  await expect(settings).toBeVisible();

  await settings.getByTestId("avatar-studio-trigger").click();
  const studio = page.getByTestId("avatar-studio");
  await expect(studio).toBeVisible();
  await expect(studio.getByText("Avatar Studio", { exact: true })).toBeVisible();
  await expect(studio.getByRole("tab", { name: "Bot", exact: true })).toBeVisible();
  await expect(studio.getByRole("tab", { name: "Upload", exact: true })).toBeVisible();
  await expect(studio.getByTestId("avatar-studio-bot-tab")).toBeVisible();

  await studio.getByRole("tab", { name: "Original", exact: true }).click();
  const defaultLook = studio.getByTestId("avatar-studio-default");
  const heart = studio.getByRole("button", { name: "Shape 12", exact: true });
  await expect(defaultLook).toHaveAttribute("aria-pressed", "true");
  await expect(studio.getByRole("button", { name: /^Shape \d+$/ })).toHaveCount(12);
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  await heart.click();
  await studio.getByRole("button", { name: "Color #FF781C" }).click();
  await expect(heart).toHaveAttribute("aria-pressed", "true");
  await expect(defaultLook).toHaveAttribute("aria-pressed", "false");
  await expect(studio.locator(".rakazo-logo-avatar image")).toBeVisible();
  await captureScreenshot(page, testInfo, "avatar-studio-bot-tab");

  await defaultLook.click();
  await expect(defaultLook).toHaveAttribute("aria-pressed", "true");
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  await heart.click();
  await studio.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(defaultLook).toHaveAttribute("aria-pressed", "true");
  await expect(heart).toHaveAttribute("aria-pressed", "false");

  await studio.getByRole("tab", { name: "Taskilo", exact: true }).click();
  const previousSize = page.viewportSize();
  await page.setViewportSize({ width: 1134, height: 650 });
  await studio.getByRole("button", { name: "3D", exact: true }).click();
  await studio.getByRole("button", { name: "Headphones", exact: true }).click();
  await studio.getByRole("button", { name: "Playful", exact: true }).click();
  await expect(studio.locator('[data-taskilo-type="echo-3d-headphones-playful"]')).toBeVisible();
  await expect(studio.getByRole("button", { name: "Done", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await captureScreenshot(page, testInfo, "avatar-studio-echo");
  if (previousSize) await page.setViewportSize(previousSize);
  await expect(studio.getByRole("button", { name: "Classic", exact: true })).toHaveCount(0);
  await studio.getByRole("button", { name: "Flat", exact: true }).click();
  const blue = studio.getByRole("button", { name: "Cobalt Blue", exact: true });
  await blue.click();
  await expect(
    studio.locator('[data-taskilo-type="echo-flat-headphones-playful"]'),
  ).toHaveAttribute("data-color", "#2A92FE");
  await studio.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await openBotPanel(page);
  await page.getByTestId("bot-settings").getByTestId("avatar-studio-trigger").click();
  await expect(
    page.getByTestId("avatar-studio").getByRole("tab", { name: "Taskilo", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(studio.locator('[data-taskilo-type="echo-flat-headphones-playful"]')).toBeVisible();
  await expect(blue).toHaveAttribute("aria-pressed", "true");
  await captureScreenshot(page, testInfo, "avatar-studio-taskilo-set");
});
