import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  completeOnboarding,
  openModelConnection,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test("one compatible connection saves several enabled models", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `enabled-models-${stamp}@rakazo.test`, "password12", `Models ${stamp}`);
  await completeOnboarding(page);
  await page.route("**/rpc/models/probeOpenAiCompatible", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ json: { models: ["alpha", "beta", "gamma"] } }),
    }),
  );
  await openUserSettings(page, "models");
  const settings = await openModelConnection(page, "OpenAI-compatible");
  await settings.getByLabel("OpenAI-compatible server URL").fill("http://127.0.0.1:8090/v1");
  await settings.getByLabel("Model id").fill("alpha");
  await settings.getByRole("button", { name: "Enabled models", exact: true }).click();
  await expect(settings.getByRole("checkbox", { name: "alpha", exact: true })).toBeChecked();
  await expect(settings.getByRole("checkbox", { name: "alpha", exact: true })).toBeDisabled();
  await settings.getByRole("checkbox", { name: "beta", exact: true }).check();
  await expect(settings.getByRole("checkbox", { name: "gamma", exact: true })).not.toBeChecked();
  const saved = page.waitForResponse("**/rpc/models/connect");
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON().json.enabledModelIds).toEqual(["beta"]);
  const credentials = await rpc<{ modelId: string; enabledModelIds: string[] }[]>(
    page,
    "models/credentials",
    {},
  );
  expect(credentials.find((c) => c.modelId === "alpha")?.enabledModelIds).toContain("beta");
  await captureScreenshot(page, testInfo, "settings-compatible-enabled-models");
});
