import { expect, test } from "@playwright/test";
import type { BotSecretMetadata, VaultRevealed } from "@rakazo/contracts";
import { captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test("named login fields stay protected through the real Vault API", async ({ page }, testInfo) => {
  await signup(page, `vault-fields-${Date.now()}@rakazo.test`, "password12", "Vault fields test");
  await completeOnboarding(page);
  await page.goto("/app");
  await page.waitForURL(/\/app\/[^/]+$/);
  await page
    .locator("main")
    .getByRole("button", { name: /^Chief/ })
    .click();
  const settings = page.getByTestId("bot-settings");
  await settings.getByText("Advanced", { exact: true }).click();
  const credentials = settings.getByTestId("bot-credentials");
  await credentials.getByTestId("credential-add").click();
  await credentials.getByTestId("credential-auth-type").selectOption("login");
  await credentials.getByTestId("credential-name").fill("members");
  await credentials.getByTestId("credential-origin").fill("https://members.example.test");
  await credentials.getByTestId("credential-username").fill("member-123");
  await credentials.getByTestId("credential-value").fill("fixture-private-password");
  await credentials.getByRole("button", { name: "Add field", exact: true }).click();
  await credentials.getByTestId("credential-field-label-2").fill("PIN");
  await credentials.getByTestId("credential-field-value-2").fill("1234");
  const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  await credentials.getByTestId("credential-otp").fill(seed);
  await expect(credentials.getByTestId("credential-field-value-2")).toHaveAttribute(
    "type",
    "password",
  );
  await credentials.getByTestId("credential-otp").scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "vault-named-login-fields");
  await credentials.getByTestId("credential-add-save").click();
  await expect(credentials.getByTestId("credential-add-form")).toHaveCount(0);
  const { scope } = await rpc<{ scope: "account" | "space" }>(page, "vault/scope", {});
  const listed = await rpc<BotSecretMetadata[]>(page, "vault/list", { scope });
  const entry = listed.find((item) => item.name === "members")!;
  expect(entry.preview).toMatchObject({
    username: "member-123",
    hasCode: true,
    loginFields: expect.arrayContaining([{ label: "PIN", hidden: true }]),
  });
  expect(JSON.stringify(listed)).not.toContain("fixture-private-password");
  expect(JSON.stringify(listed)).not.toContain(seed);
  const confirmation = await page.request.post("/api/auth/confirm-identity", {
    data: { password: "password12" },
  });
  expect(confirmation.ok()).toBe(true);
  const revealed = await rpc<VaultRevealed>(page, "vault/reveal", { scope, name: "members" });
  expect(revealed).toMatchObject({
    fields: expect.arrayContaining([{ label: "PIN", value: "1234", hidden: true }]),
    code: { value: expect.stringMatching(/^\d{6}$/), endsAt: expect.any(Number) },
  });
  expect(JSON.stringify(revealed)).not.toContain(seed);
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
