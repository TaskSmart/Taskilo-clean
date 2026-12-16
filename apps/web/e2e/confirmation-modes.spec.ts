import { expect, test } from "@playwright/test";
import type { ActionApprovalRule, ActionAutoReviewSettings } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`confirmation modes and blocks persist (${variant})`, async ({ page }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `confirm-mode-${variant}-${Date.now()}@example.test`,
      "password12",
      "Confirmation fixture",
    );
    await completeOnboarding(page);
    async function openConfirmations() {
      if (variant === "narrow-dark") {
        await page.getByRole("button", { name: "Open navigation", exact: true }).click();
      }
      const settings = await openUserSettings(page);
      await settings.getByTestId("advanced-settings").locator("summary").click();
      return settings.getByTestId("action-confirmation-settings");
    }
    let confirmations = await openConfirmations();
    const mode = confirmations.getByRole("combobox", { name: "Confirmation mode" });
    await expect(mode).toHaveValue("ask");
    for (const value of ["never", "auto", "ask", "never"] as const) {
      await mode.selectOption(value);
      await expect(mode).toBeEnabled();
      await expect
        .poll(async () => (await rpc<ActionAutoReviewSettings>(page, "autoReview/get", {})).mode)
        .toBe(value);
    }
    await confirmations.getByRole("combobox", { name: "Rule target" }).selectOption("connector");
    await confirmations.getByRole("textbox", { name: "Match value" }).fill("mail-example");
    await confirmations.getByRole("button", { name: "Block action", exact: true }).click();
    await expect(confirmations.getByText("Block mail-example", { exact: true })).toBeVisible();
    expect(await rpc<ActionApprovalRule[]>(page, "approvalRules/list", {})).toMatchObject([
      { effect: "deny", matchKind: "connector", matchValue: "mail-example" },
    ]);
    const effectPicker = confirmations.getByRole("combobox", { name: "mail-example", exact: true });
    for (const effect of ["always_allow", "require_approval", "deny"] as const) {
      await effectPicker.selectOption(effect);
      await expect(effectPicker).toBeEnabled();
      await expect
        .poll(
          async () => (await rpc<ActionApprovalRule[]>(page, "approvalRules/list", {}))[0]?.effect,
        )
        .toBe(effect);
    }
    await page.reload();
    confirmations = await openConfirmations();
    await expect(confirmations.getByRole("combobox", { name: "Confirmation mode" })).toHaveValue(
      "never",
    );
    await expect(confirmations.getByText("Block mail-example", { exact: true })).toBeVisible();
    await confirmations
      .getByRole("combobox", { name: "mail-example", exact: true })
      .scrollIntoViewIfNeeded();
    expect(await confirmations.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await captureScreenshot(page, testInfo, `confirmation-modes-${variant}`);
    await confirmations.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(confirmations.getByText("Block mail-example", { exact: true })).toHaveCount(0);
    expect(await rpc(page, "approvalRules/list", {})).toEqual([]);
  });
}
