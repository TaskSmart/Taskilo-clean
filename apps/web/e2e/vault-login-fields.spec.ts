import { expect, test } from "@playwright/test";
import type { BotSecretMetadata, VaultRevealed } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test("named login fields stay protected through the real Vault API", async ({ page }, testInfo) => {
  await signup(page, `vault-fields-${Date.now()}@rakazo.test`, "password12", "Vault fields test");
  await completeOnboarding(page);
  const settings = await openUserSettings(page, "vault");
  await settings.getByTestId("vault-new").click();
  await page.getByTestId("vault-new-login").click();
  const editor = page.getByTestId("vault-editor");
  await editor.getByLabel("Site", { exact: true }).fill("https://members.example.test");
  const fields = editor.getByTestId("login-field");
  const values = fields.locator("input:not([aria-label='Label'])");
  await values.nth(0).fill("member-123");
  await values.nth(1).fill("fixture-private-password");
  await editor.getByRole("button", { name: "Add field", exact: true }).click();
  await fields.nth(2).getByLabel("Label", { exact: true }).fill("PIN");
  await values.nth(2).fill("1234");
  await expect(values.nth(2)).toHaveAttribute("type", "password");
  const seed = "GEZDGNBVGY3TQOJQ".repeat(2);
  await editor.getByRole("button", { name: "Add an authenticator key" }).click();
  await editor.getByLabel("Authenticator key", { exact: true }).fill(seed);
  await captureScreenshot(page, testInfo, "vault-named-login-fields");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toHaveCount(0);
  const scope = "account";
  const listed = await rpc<BotSecretMetadata[]>(page, "vault/list", { scope });
  const entry = listed.find((item) => item.origin === "https://members.example.test")!;
  expect(entry.preview).toMatchObject({
    username: "member-123",
    otp: true,
    loginFields: expect.arrayContaining([{ label: "PIN", hidden: true }]),
  });
  expect(JSON.stringify(listed)).not.toContain("fixture-private-password");
  expect(JSON.stringify(listed)).not.toContain(seed);
  const blocked = await page.request.post("/rpc/vault/reveal", {
    data: { json: { scope, name: entry.name } },
  });
  expect(blocked.status()).toBe(403);
  expect((await blocked.json()).json.code).toBe("IDENTITY_CONFIRMATION_REQUIRED");
  expect(await blocked.text()).not.toContain(seed);
  const confirmation = await page.request.post("/api/auth/confirm-identity", {
    headers: { Origin: new URL(page.url()).origin },
    data: { password: "password12" },
  });
  expect(confirmation.ok()).toBe(true);
  const revealed = await rpc<VaultRevealed>(page, "vault/reveal", { scope, name: entry.name });
  expect(revealed).toMatchObject({
    fields: expect.arrayContaining([{ label: "PIN", value: "1234", hidden: true }]),
    code: { value: expect.stringMatching(/^\d{6}$/), endsAt: expect.any(Number) },
  });
  // Only a confirmed account owner can recover the key for editing.
  expect(revealed).toMatchObject({ otp: seed });
  expect(
    await page
      .locator("input")
      .evaluateAll((inputs) =>
        inputs.some(
          (input) =>
            input instanceof HTMLInputElement &&
            ["fixture-private-password", "1234", "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"].includes(
              input.value,
            ),
        ),
      ),
  ).toBe(false);
});
