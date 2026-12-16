import { expect, test } from "@playwright/test";
import type { ActionApprovalRule, Space } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test("confirmation rules inherit across Spaces until an override is selected", async ({
  page,
}, testInfo) => {
  await signup(
    page,
    `confirmation-scope-${Date.now()}@rakazo.test`,
    "password12",
    "Confirmation test",
  );
  await completeOnboarding(page);
  const other = await rpc<Space>(page, "spaces/create", { name: "Confirmations second Space" });
  const settings = await openUserSettings(page);
  await settings.getByTestId("advanced-settings").locator("summary").click();
  const confirmations = settings.getByTestId("action-confirmation-settings");
  await confirmations.getByRole("button", { name: "Ask before purchases" }).click();
  await expect(confirmations.getByRole("button", { name: "Remove", exact: true })).toHaveCount(1);
  const inOther = async <T>(procedure: string, input: unknown): Promise<T> => {
    const response = await page.request.post(`/rpc/${procedure}`, {
      headers: { "x-rakazo-space-id": other.id },
      data: { json: input },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).json as T;
  };
  const inherited = await inOther<ActionApprovalRule[]>("approvalRules/list", {});
  expect(inherited).toMatchObject([
    { effect: "require_approval", matchKind: "category", matchValue: "purchase" },
  ]);
  const override = confirmations.getByRole("checkbox", {
    name: "Use different confirmations in this Space",
  });
  await override.click();
  await expect(override).toBeChecked();
  await expect(override).toBeEnabled();
  await inOther("approvalRules/remove", { id: inherited[0]!.id });
  expect(await inOther("approvalRules/list", {})).toEqual([]);
  await expect(confirmations.getByRole("button", { name: "Remove", exact: true })).toHaveCount(1);
  const mode = confirmations.getByRole("combobox", { name: "Confirmation mode" });
  await mode.selectOption("auto");
  await expect(mode).toBeEnabled();
  await expect(mode).toHaveValue("auto");
  expect(await inOther("autoReview/get", {})).toMatchObject({ enabled: false, mode: "ask" });
  await captureScreenshot(page, testInfo, "confirmation-space-override");
  await override.click();
  await expect(override).not.toBeChecked();
  await expect(override).toBeEnabled();
  await expect(confirmations.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  await expect(mode).toHaveValue("ask");
});
