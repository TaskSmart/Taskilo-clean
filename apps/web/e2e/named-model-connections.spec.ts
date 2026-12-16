import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openUserSettings, signup } from "./helpers/helpers";

test("named connections keep separate endpoints and rename without exposing keys", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const stamp = Date.now();
  await signup(page, `connections-${stamp}@rakazo.test`, "password12", `Connections ${stamp}`);
  await completeOnboarding(page);
  const spaceId = await page.evaluate(() => localStorage.getItem("rakazo:space-id"));
  const headers: Record<string, string> = spaceId ? { "x-rakazo-space-id": spaceId } : {};
  const connections: Array<{ id: string }> = [];
  for (const [label, port] of [
    ["Work", 8091],
    ["Home", 8092],
  ] as const) {
    const response = await page.request.post("/rpc/models/connect", {
      headers,
      data: {
        json: {
          provider: "openai-compatible",
          credentialId: null,
          label,
          makeDefault: false,
          modelId: "same-model",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          apiKey: `fake-${label}-key`,
        },
      },
    });
    expect(response.ok()).toBe(true);
    connections.push((await response.json()).json);
  }
  expect(connections[0]!.id).not.toBe(connections[1]!.id);
  const settings = await openUserSettings(page, "models");
  await settings.getByPlaceholder("Search providers").fill("OpenAI-compatible");
  await settings.getByRole("button").filter({ hasText: "OpenAI-compatible" }).first().click();
  const picker = settings.getByRole("combobox", { name: "Connection", exact: true });
  await picker.selectOption(connections[1]!.id);
  await expect(settings.getByLabel("OpenAI-compatible server URL")).toHaveValue(
    "http://127.0.0.1:8092/v1",
  );
  await expect(settings.getByLabel("API key", { exact: true })).toHaveValue("");
  await settings.getByLabel("Name", { exact: true }).fill("Home lab");
  const rename = page.waitForResponse("**/rpc/models/rename");
  await settings.getByRole("button", { name: "Save name", exact: true }).click();
  expect((await rename).ok()).toBe(true);
  await expect(picker.locator("option:checked")).toHaveText("Home lab");
  await captureScreenshot(page, testInfo, "named-model-connections");
  await picker.selectOption(connections[0]!.id);
  await expect(settings.getByLabel("OpenAI-compatible server URL")).toHaveValue(
    "http://127.0.0.1:8091/v1",
  );
  await picker.selectOption("__new__");
  await expect(settings.getByLabel("OpenAI-compatible server URL")).toHaveValue("");
  await expect(settings.getByLabel("API key", { exact: true })).toHaveValue("");
});
