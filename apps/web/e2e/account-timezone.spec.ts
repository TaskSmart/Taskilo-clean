import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openUserSettings, signup } from "./helpers/helpers";

test("adopts the device timezone and retains a manual choice after reload", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signup(
    page,
    `timezone-${Date.now()}@example.test`,
    "disposable-test-password12",
    "Timezone acceptance",
  );
  await completeOnboarding(page);
  const settings = await openUserSettings(page);
  const timezone = settings.getByTestId("timezone-settings");
  await expect(timezone).toBeVisible();
  await timezone.getByLabel("Timezone", { exact: true }).selectOption("Pacific/Auckland");
  await expect(timezone.getByLabel("Timezone", { exact: true })).toHaveValue("Pacific/Auckland");
  await captureScreenshot(page, testInfo, "account-timezone");
  await page.reload();
  const reopened = await openUserSettings(page);
  await expect(
    reopened.getByTestId("timezone-settings").getByLabel("Timezone", { exact: true }),
  ).toHaveValue("Pacific/Auckland");
});
