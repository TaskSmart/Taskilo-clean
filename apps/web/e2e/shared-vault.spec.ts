import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  chooseOption,
  completeOnboarding,
  openUserSettings,
  signup,
} from "./helpers/helpers";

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
  const vault = settings.getByTestId("vault-settings");
  await expect(vault).toBeVisible();
  await vault.getByTestId("credential-add").click();
  await vault.getByLabel("Title", { exact: true }).fill("Travel");
  await chooseOption(vault.getByTestId("credential-auth-type"), "Card");
  await vault.getByLabel("Card number", { exact: true }).fill("4242 4242 4242 4242");
  await vault.getByLabel("Expiry", { exact: true }).fill("08/30");
  await vault.getByLabel("Security code", { exact: true }).fill("123");
  const saved = page.waitForResponse("**/rpc/vault/put");
  await vault.getByTestId("credential-add-save").click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  const item = (await response.json()).json;
  expect(item.preview.card).toMatchObject({ brand: "Visa", last4: "4242" });
  expect(JSON.stringify(item)).not.toContain("4242424242424242");
  const row = vault.getByTestId("bot-credential-row").filter({ hasText: "Travel" });
  await expect(row).toContainText("Visa ·· 4242");
  await row.getByRole("button", { name: "Edit details", exact: true }).click();
  await row.getByLabel("Note", { exact: true }).fill("For travel");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("For travel");
  await vault.getByTestId("credential-add").click();
  await vault.getByLabel("Title", { exact: true }).fill("Home");
  await chooseOption(vault.getByTestId("credential-auth-type"), "Contact");
  await vault.getByLabel("Name", { exact: true }).fill("Example Person");
  await vault.getByLabel("City", { exact: true }).fill("Paris");
  await vault.getByTestId("credential-add-save").click();
  await expect(vault.getByTestId("bot-credential-row").filter({ hasText: "Home" })).toContainText(
    "Paris",
  );
  await captureScreenshot(page, testInfo, "shared-vault-card-contact");
  await row.getByRole("button", { name: "Reveal", exact: true }).click();
  await expect(vault.getByRole("heading", { name: "Confirm it's you", exact: true })).toBeVisible();
  await vault.getByLabel("Current password", { exact: true }).fill("disposable-test-password12");
  await vault.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(vault.getByText("4242424242424242", { exact: true })).toBeVisible();
  await vault.getByRole("button", { name: "Close", exact: true }).click();
  await expect(vault.getByText("4242424242424242", { exact: true })).toHaveCount(0);
});
