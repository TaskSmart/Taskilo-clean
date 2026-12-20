import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openUserSettings, signup } from "./helpers/helpers";

test("manages encrypted cards and contacts and confirms identity before reveal", async ({
  page,
}, testInfo) => {
  await signup(
    page,
    `vault-${Date.now()}@example.test`,
    "disposable-test-password12",
    "Vault acceptance",
  );
  await completeOnboarding(page);
  const settings = await openUserSettings(page, "vault");
  const vault = settings.getByTestId("vault");
  const editor = page.getByTestId("vault-editor");
  const save = editor.getByRole("button", { name: "Save", exact: true });
  await vault.getByTestId("vault-new").click();
  await page.getByTestId("vault-new-contact").click();
  await editor.getByLabel("Label", { exact: true }).fill("Home");
  await editor.getByLabel("Full name", { exact: true }).fill("Example Person");
  await editor.getByLabel("City", { exact: true }).fill("Paris");
  await save.click();
  await vault.getByText("Home", { exact: true }).click();
  const detail = page.getByTestId("vault-item-detail");
  await expect(detail).toContainText("Paris");
  await page.getByTestId("settings-back").click();

  await vault.getByTestId("vault-new").click();
  await page.getByTestId("vault-new-card").click();
  await editor.getByLabel("Card number", { exact: true }).fill("4242424242424242");
  await editor.getByLabel("Expiry", { exact: true }).fill("0830");
  await editor.getByLabel("Security code", { exact: true }).fill("123");
  const saved = page.waitForResponse("**/rpc/vault/put");
  await save.click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const item = (await response.json()).json;
  expect(item.preview.card).toMatchObject({ brand: "Visa", last4: "4242" });
  expect(JSON.stringify(item)).not.toContain("4242424242424242");
  const row = vault.getByText("Visa ·· 4242", { exact: true });
  await expect(row).toBeVisible();
  await captureScreenshot(page, testInfo, "shared-vault-card-contact");
  await row.click();
  const number = detail.getByTestId("vault-item-card-number");
  await expect(number).toContainText("•••• 4242");
  await detail.getByTestId("vault-item-show").click();
  const confirmation = page.getByRole("dialog", { name: "Confirm it's you" });
  await confirmation
    .getByLabel("Current password", { exact: true })
    .fill("disposable-test-password12");
  await confirmation.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(number).toContainText("4242 4242 4242 4242");
  await detail.getByTestId("vault-item-show").click();
  await expect(number).toContainText("•••• 4242");
  await detail.getByRole("button", { name: "Edit", exact: true }).click();
  await editor.getByRole("button", { name: "Add a note" }).click();
  await editor.getByLabel("When to use", { exact: true }).fill("For travel");
  await save.click();
  await expect(editor).toHaveCount(0);
  await expect(vault.getByText(/For travel/)).toBeVisible();
});
