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
  const provider = settings.getByTestId("model-provider-page");
  const row = (index: number) => settings.getByTestId(`model-provider-${connections[index]!.id}`);
  await row(1).getByRole("button").click();
  await expect(provider.getByLabel("OpenAI-compatible server URL")).toHaveValue(
    "http://127.0.0.1:8092/v1",
  );
  await expect(provider.getByLabel("API key", { exact: true })).toHaveValue("");
  await provider.getByRole("button", { name: "Rename", exact: true }).click();
  const name = provider.getByLabel("Name", { exact: true });
  await name.fill("Home lab");
  const rename = page.waitForResponse("**/rpc/models/rename");
  await name.press("Enter");
  expect((await rename).ok()).toBe(true);
  await expect(provider.getByRole("button", { name: "Rename", exact: true })).toBeVisible();
  await provider.getByRole("button", { name: "Back", exact: true }).click();
  await expect(row(1)).toContainText("Home lab");
  await captureScreenshot(page, testInfo, "named-model-connections");
  await row(0).getByRole("button").click();
  await expect(provider.getByLabel("OpenAI-compatible server URL")).toHaveValue(
    "http://127.0.0.1:8091/v1",
  );
  await provider.getByRole("button", { name: "Back", exact: true }).click();
  await settings.getByRole("button", { name: "Add provider", exact: true }).click();
  await page.getByRole("option", { name: "OpenAI-compatible", exact: true }).click();
  const fresh = settings.getByTestId("model-connection");
  await expect(fresh.getByLabel("OpenAI-compatible server URL")).toHaveValue("");
  await expect(fresh.getByLabel("API key", { exact: true })).toHaveValue("");
});
