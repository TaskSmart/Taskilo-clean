import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { ActionApprovalRule } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test.skip(
  process.env.TASKILO_DESTINATION_TRUST_ACCEPTANCE !== "1",
  "Requires a disposable local API",
);
for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`site confirmation rules retain account and Space boundaries (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `destination-trust-${randomUUID()}@example.test`,
      "password12",
      "Destination fixture",
    );
    await completeOnboarding(page);
    if (variant === "narrow-dark")
      await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    const panel = await openUserSettings(page);
    await panel.getByText("Advanced", { exact: true }).click();
    await panel.getByLabel("Rule target", { exact: true }).selectOption("site");
    await panel.getByLabel("Match value", { exact: true }).fill("DOCS.Alice.github.io.");
    await panel.getByRole("button", { name: "Block action", exact: true }).click();
    await expect(panel.getByText("Block alice.github.io", { exact: true })).toBeVisible();
    let rules = await rpc<ActionApprovalRule[]>(page, "approvalRules/list", {});
    expect(rules).toEqual([
      expect.objectContaining({ matchKind: "site", matchValue: "alice.github.io", effect: "deny" }),
    ]);
    await panel.getByLabel("alice.github.io", { exact: true }).selectOption("always_allow");
    await expect(
      panel.getByText("Allow alice.github.io without asking", { exact: true }),
    ).toBeVisible();
    rules = await rpc<ActionApprovalRule[]>(page, "approvalRules/list", {});
    expect(rules).toEqual([
      expect.objectContaining({
        matchKind: "site",
        matchValue: "alice.github.io",
        effect: "always_allow",
      }),
    ]);
    await captureScreenshot(page, testInfo, `destination-trust-${variant}`);
    await panel.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(
      panel.getByText("Allow alice.github.io without asking", { exact: true }),
    ).toHaveCount(0);
    expect(await rpc(page, "approvalRules/list", {})).toEqual([]);
  });
}
