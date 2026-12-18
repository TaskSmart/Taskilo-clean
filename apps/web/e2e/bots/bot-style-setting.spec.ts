import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  signup,
} from "../helpers/helpers";

test("bot style stays available when bootstrap omits the saved preference", async ({
  page,
}, testInfo) => {
  await page.route("**/rpc/bootstrap", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    delete body.json.me.botAvatarSet;
    await route.fulfill({ response, json: body });
  });
  await signup(page, `bot-style-${Date.now()}@rakazo.test`, "password12", "Tester");
  await completeOnboarding(page);
  const settings = await openUserSettings(page);
  const picker = settings.getByTestId("bot-style-select");
  const preview = settings.getByTestId("bot-style-preview");
  const original = picker.getByRole("button", { name: "Original", exact: true });
  const taskilo = picker.getByRole("button", { name: "Taskilo", exact: true });
  await expect(original).toBeVisible();
  await expect(original).toHaveAttribute("aria-pressed", "false");
  await expect(taskilo).toHaveAttribute("aria-pressed", "true");
  await expect(preview.locator("[data-taskilo-type]")).toHaveCount(3);
  await captureScreenshot(page, testInfo, "bot-style-taskilo");
  await original.click();
  await expect(original).toHaveAttribute("aria-pressed", "true");
  await expect(preview.locator(".rakazo-logo-avatar")).toHaveCount(3);
  await captureScreenshot(page, testInfo, "bot-style-original");
  await page.unroute("**/rpc/bootstrap");
  await page.reload();
  await openUserSettings(page);
  await expect(
    page.getByTestId("bot-style-select").getByRole("button", { name: "Original", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
