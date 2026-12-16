import { expect, test } from "@playwright/test";
import type { ActionApprovalRule, Space } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  configureApprovalChecker,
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
  await configureApprovalChecker(page);
  const other = await rpc<Space>(page, "spaces/create", { name: "Confirmations second Space" });
  const { spaces } = await rpc<{ spaces: Space[] }>(page, "spaces/list", {});
  const first = spaces.find((space) => space.id !== other.id)!;
  await rpc(page, "approvalRules/set", {
    scope: "account",
    effect: "require_approval",
    matchKind: "category",
    matchValue: "purchase",
  });
  const settings = await openUserSettings(page);
  await settings.getByTestId("settings-nav-spaces").click();
  await settings.getByRole("button", { name: `Manage ${first.name}`, exact: true }).click();
  const confirmations = settings.getByTestId("space-setting-confirmations");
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
  const customize = confirmations.getByRole("button", { name: "Customize Approvals" });
  await customize.click();
  const rules = confirmations.getByTestId("approval-rules-require_approval");
  await expect(rules).toContainText("Purchase");
  await inOther("approvalRules/remove", { id: inherited[0]!.id, scope: "account" });
  expect(await inOther("approvalRules/list", {})).toEqual([]);
  await expect(rules).toContainText("Purchase");
  const auto = confirmations
    .getByTestId("approval-mode")
    .getByRole("button", { name: "Auto", exact: true });
  await auto.click();
  await expect(auto).toHaveAttribute("aria-pressed", "true");
  expect(await inOther("autoReview/get", {})).toMatchObject({ mode: "ask" });
  await captureScreenshot(page, testInfo, "confirmation-space-override");
  await confirmations.getByRole("button", { name: "Use account settings for Approvals" }).click();
  await expect(customize).toBeEnabled();
  await expect(rules).toHaveCount(0);
  expect(await rpc(page, "approvalRules/effective", {})).toMatchObject({ mode: "ask", rules: [] });
});
