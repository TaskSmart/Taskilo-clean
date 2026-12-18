import { expect, test } from "@playwright/test";
import type { ActionApprovalRule, ActionAutoReviewSettings } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  configureApprovalChecker,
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
    await configureApprovalChecker(page);
    // Connector rules are created from an action and subsequently edited in Settings.
    await rpc(page, "approvalRules/set", {
      scope: "account",
      effect: "deny",
      matchKind: "connector",
      matchValue: "mail-example",
    });
    async function openConfirmations() {
      if (variant === "narrow-dark" && !new URL(page.url()).searchParams.has("settings")) {
        await page.getByRole("button", { name: "Open navigation", exact: true }).click();
      }
      const settings = await openUserSettings(page);
      if ((await settings.getAttribute("data-settings-section")) !== "confirmations")
        await settings.getByTestId("settings-nav-confirmations").click();
      return settings.getByTestId("approval-settings");
    }
    const confirmations = await openConfirmations();
    const mode = confirmations.getByTestId("approval-mode");
    await expect(mode.getByRole("button", { name: "Ask", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const modes = { never: "Never ask", auto: "Auto", ask: "Ask" };
    for (const value of ["never", "auto", "ask", "never"] as const) {
      const button = mode.getByRole("button", { name: modes[value], exact: true });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect
        .poll(async () => (await rpc<ActionAutoReviewSettings>(page, "autoReview/get", {})).mode)
        .toBe(value);
    }
    const connector = confirmations.getByRole("group", { name: "Mail-example", exact: true });
    const effects = { always_allow: "Allow", require_approval: "Ask", deny: "Block" };
    for (const effect of ["always_allow", "require_approval", "deny"] as const) {
      await connector.getByRole("button", { name: effects[effect], exact: true }).click();
      await expect(confirmations.getByTestId(`approval-rules-${effect}`)).toContainText(
        "Mail-example",
      );
      await expect
        .poll(() => rpc<ActionApprovalRule[]>(page, "approvalRules/list", {}))
        .toMatchObject([{ effect, matchKind: "connector", matchValue: "mail-example" }]);
    }
    await page.reload();
    await openConfirmations();
    await expect(mode.getByRole("button", { name: "Never ask", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(confirmations.getByTestId("approval-rules-deny")).toContainText("Mail-example");
    await connector.scrollIntoViewIfNeeded();
    expect(await confirmations.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await captureScreenshot(page, testInfo, `confirmation-modes-${variant}`);
    await confirmations.getByRole("button", { name: "Remove Mail-example", exact: true }).click();
    await expect(connector).toHaveCount(0);
    expect(await rpc(page, "approvalRules/list", {})).toEqual([]);
  });
}
