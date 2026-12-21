import { expect, test } from "@playwright/test";
import {
  captureScreenshot,
  chooseOption,
  completeOnboarding,
  openModelConnection,
  openUserSettings,
  signup,
} from "./helpers/helpers";

test("custom model headers stay in advanced settings and values remain masked", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `headers-${stamp}@rakazo.test`, "password12", `Headers ${stamp}`);
  await completeOnboarding(page);
  await page.route("**/rpc/models/probeOpenAiCompatible", async (route) => {
    if (
      route.request().postDataJSON().json.headers?.["x-subscription"] !== "fake-subscription-secret"
    ) {
      await route.fulfill({ json: { json: { models: [] } } });
      return;
    }
    expect(route.request().postDataJSON().json.apiProtocol).toBe("responses");
    expect(route.request().postDataJSON().json.headers).toEqual({
      "x-subscription": "fake-subscription-secret",
    });
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ json: { models: ["fixture-model"] } }),
    });
  });
  await openUserSettings(page, "models");
  const settings = await openModelConnection(page, "OpenAI-compatible");
  await settings.getByLabel("OpenAI-compatible server URL").fill("http://127.0.0.1:8090/v1");
  await settings.getByLabel("Model id").fill("fixture-model");
  await expect(settings.getByRole("button", { name: "Add header" })).toBeHidden();
  await settings.getByText("Advanced", { exact: true }).click();
  await chooseOption(settings.getByLabel("Protocol", { exact: true }), "Responses");
  await settings.getByRole("button", { name: "Add header" }).click();
  await settings.getByLabel("Header name", { exact: true }).fill("x-subscription");
  const value = settings.getByLabel("Header value", { exact: true });
  await value.fill("fake-subscription-secret");
  await expect(value).toHaveAttribute("type", "password");
  await expect(settings.getByRole("combobox", { name: "Models from server" })).toBeVisible();
  await captureScreenshot(page, testInfo, "settings-custom-model-headers");
});
