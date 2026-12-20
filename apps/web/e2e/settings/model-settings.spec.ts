import type { IncomingMessage } from "node:http";

import { createServer } from "node:http";

import type { AddressInfo } from "node:net";

import type { Route } from "@playwright/test";

import { expect, test } from "@playwright/test";

import type { MediaModelsView, ModelRoleSettings } from "@rakazo/contracts";

import {
  captureScreenshot,
  chooseOption,
  completeOnboarding,
  manageModelConnection,
  modelConnectionDialog,
  openBotSettings,
  openModelConnection,
  openUserSettings,
  pickReopenedModel,
  rpc,
  signup,
} from "../helpers/helpers";

const LOCAL_MODEL_ID = "rakazo-e2e-local";

const SECOND_MODEL_ID = "rakazo-e2e-second";

const LOCAL_MODEL_REPLY = "OpenAI-compatible endpoint verified end to end.";

test("custom connections persist reasoning support and bot thinking", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const userName = `Reasoning ${stamp}`;
  await signup(page, `reasoning-model-${stamp}@rakazo.test`, "password12", userName);
  await completeOnboarding(page);
  await openUserSettings(page, "models");
  await page.getByPlaceholder("Search providers").fill("openai-compatible");
  await page.getByRole("button", { name: /OpenAI-compatible/ }).click();
  await page.getByLabel("OpenAI-compatible server URL").fill("http://127.0.0.1:8090/v1");
  await page.getByLabel("Model id").fill("arbitrary-model");
  await expect(page.getByRole("checkbox", { name: "Supports thinking" })).toBeHidden();
  await expect(page.getByRole("checkbox", { name: "Supports images" })).toBeHidden();
  await page.getByText("Advanced", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Supports thinking" }).check();
  await page.getByRole("combobox", { name: "Reasoning effort", exact: true }).selectOption("low");
  await page.getByLabel("Maximum output tokens").fill("8192");
  await page.getByLabel("Context limit").fill("65536");
  await page.getByRole("checkbox", { name: "Supports images" }).check();
  await page.getByLabel("Maximum images per request").fill("1");
  await captureScreenshot(page, testInfo, "openai-compatible-thinking-connection");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const credentials = await rpc<
    Array<{
      modelId?: string;
      reasoning?: boolean;
      thinkingLevel?: string | null;
      maxTokens?: number;
      contextWindow?: number;
      supportsImages?: boolean;
      maxImagesPerPrompt?: number;
    }>
  >(page, "models/credentials", {});
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.reasoning).toBe(true);
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.thinkingLevel).toBe(
    "low",
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.maxTokens).toBe(8192);
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.contextWindow).toBe(
    65536,
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.supportsImages).toBe(
    true,
  );
  expect(credentials.find((entry) => entry.modelId === "arbitrary-model")?.maxImagesPerPrompt).toBe(
    1,
  );
  await page.reload();
  await openUserSettings(page, "models");
  await page.getByText("Advanced", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Supports thinking" })).toBeChecked();
  await expect(page.getByRole("combobox", { name: "Reasoning effort", exact: true })).toHaveValue(
    "low",
  );
  await expect(page.getByLabel("Maximum output tokens")).toHaveValue("8192");
  await expect(page.getByLabel("Context limit")).toHaveValue("65536");
  await expect(page.getByRole("checkbox", { name: "Supports images" })).toBeChecked();
  await expect(page.getByLabel("Maximum images per request")).toHaveValue("1");
  await page.getByLabel("Maximum images per request").fill("");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const clearedCredentials = await rpc<
    Array<{
      modelId?: string;
      maxImagesPerPrompt?: number;
    }>
  >(page, "models/credentials", {});
  expect(
    clearedCredentials.find((entry) => entry.modelId === "arbitrary-model")?.maxImagesPerPrompt,
  ).toBeUndefined();
  await page.getByRole("button", { name: "Close model settings" }).click();
  await page.locator("main").getByRole("button", { name: "Steve", exact: true }).click();
  const settings = page.getByTestId("bot-settings");
  await expect(settings).toBeVisible();
  const advanced = settings.getByTestId("bot-settings-advanced");
  await advanced.evaluate((element) => {
    (element as HTMLDetailsElement).open = true;
  });
  // NativeSelect sits inside a wrapping <label>, so label text includes option
  // copy and getByLabel(..., { exact: true }) misses the control. Use the
  // combobox accessible name, matching other model E2E tests.
  const model = settings.getByRole("combobox", { name: "Model", exact: true });
  await expect(model).toBeVisible();
  await expect(model).toContainText("arbitrary-model");
  // Value key — not a /arbitrary-model/ label match, which also hits "Space default (arbitrary-model)".
  await model.selectOption("openai-compatible::arbitrary-model");
  const thinking = settings.getByRole("combobox", { name: "Thinking", exact: true });
  await expect(thinking).toBeVisible();
  await thinking.selectOption("low");
  await thinking.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "openai-compatible-thinking");
  const saved = page.waitForResponse(
    (response) => response.url().includes("/rpc/bots/update") && response.ok(),
  );
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  await saved;
  await page.reload();
  await page.locator("main").getByRole("button", { name: "Steve", exact: true }).click();
  await expect(settings).toBeVisible();
  await advanced.evaluate((element) => {
    (element as HTMLDetailsElement).open = true;
  });
  await expect(thinking).toHaveValue("low");
});

test.afterEach(async ({ page }) => {
  // Finish intercepted responses before the browser context is disposed.
  await page.unrouteAll({ behavior: "wait" });
});

test("model settings cleanup frames", { tag: "@nightly" }, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const stamp = Date.now();
  await signup(page, `model-cleanup-${stamp}@rakazo.test`, "password12", "Model Preview");
  await completeOnboarding(page);
  // Keep account persistence real; the harness supplies offline provider verification.
  // Hide the deployment default so the first frame exercises the empty-provider state.
  let providerConnected = false;
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Record<string, unknown>;
    };
    body.json.needsModel = !providerConnected;
    await route.fulfill({ response, json: body });
  });
  await openUserSettings(page, "models");
  const mainList = page.getByTestId("model-role-main");
  await expect(mainList.getByTestId("model-role-default")).toContainText("Connect a model");
  const dialog = await openModelConnection(page, "OpenRouter");
  await expect(dialog.getByLabel("API key")).toBeVisible();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-1-not-connected");
  await dialog.getByLabel("API key").fill("rejected-fixture-key");
  await dialog.getByRole("button", { name: "Connect API key", exact: true }).click();
  await expect(
    dialog.getByText("API key was rejected by the provider.", { exact: true }),
  ).toBeVisible();
  const rejected = await rpc<
    Array<{
      provider: string;
    }>
  >(page, "models/credentials", {});
  expect(rejected.some((credential) => credential.provider === "openrouter")).toBe(false);
  await captureScreenshot(page, testInfo, "model-settings-cleanup-1a-rejected-key");
  // Connecting from the empty first slot makes the provider's model the main model.
  await dialog.getByLabel("API key").fill("fake-cleanup-api-key");
  await expect(dialog.getByText("Zero data retention", { exact: true })).toBeVisible();
  const retention = dialog.locator("[role='switch']");
  await expect(retention).toHaveAttribute("aria-checked", "false");
  await retention.click();
  await expect(retention).toHaveAttribute("aria-checked", "true");
  await captureScreenshot(page, testInfo, "model-settings-cleanup-1b-zero-data-retention");
  providerConnected = true;
  await dialog.getByRole("button", { name: "Connect API key", exact: true }).click();
  await expect(dialog).toBeHidden();
  const connected = await rpc<
    Array<{
      provider: string;
      zeroDataRetention?: boolean;
    }>
  >(page, "models/credentials", {});
  expect(connected.find((credential) => credential.provider === "openrouter")).toMatchObject({
    zeroDataRetention: true,
  });
  await pickReopenedModel(page);
  const primary = mainList.getByTestId("model-role-row-1");
  await expect(primary).toContainText("OpenRouter");
  const addFallback = mainList.getByRole("button", { name: "Add fallback", exact: true });
  await expect(addFallback).toBeVisible();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-2-connected");
  const model = primary.getByRole("button", { name: /^Change / });
  await model.click();
  const options = page.getByRole("listbox", { name: "Model options" });
  await expect(options).toBeVisible();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-3-model-dropdown-open");
  // The popup must paint above the settings scroll pane, including its lower edge.
  const popup = page.locator('[data-slot="popover-content"]');
  await expect(popup).toBeVisible();
  expect(
    await popup.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.bottom - 2);
      return hit !== null && element.contains(hit);
    }),
  ).toBe(true);
  const search = page.getByRole("combobox", { name: "Search models" });
  await expect(search).toBeFocused();
  await search.fill("gpt");
  const firstModel = await options
    .getByRole("option")
    .first()
    .locator("span")
    .first()
    .textContent();
  if (!firstModel) throw new Error("Missing model label");
  await search.press("Home");
  await search.press("Enter");
  await expect(popup).toBeHidden();
  await expect(primary).toContainText(firstModel);
  await primary.getByRole("button", { name: /^Change / }).click();
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(popup).toBeHidden();
  await primary.getByRole("button", { name: /^Change / }).click();
  await expect(search).toBeFocused();
  await mainList.getByRole("heading", { name: "Main model", exact: true }).click();
  await expect(popup).toBeHidden();
  // Choosing a fallback saves it at once; there is no separate save step.
  await addFallback.click();
  await expect(options).toBeVisible();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-4-backup-menu-open");
  const backupItem = options.getByRole("option").first();
  const backupLabel = (await backupItem.textContent())?.trim();
  if (!backupLabel) throw new Error("Missing backup model label");
  await backupItem.click();
  await expect(options).toBeHidden();
  await expect(mainList.getByTestId("model-role-row-2")).toContainText(backupLabel);
  await expect.poll(async () => (await rpc<unknown[]>(page, "models/backups", {})).length).toBe(1);
  await mainList.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-5-backup-added");
  // A bot that keeps its own model sits behind a small count by the Main model heading.
  await page.route("**/rpc/bots/list", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Array<Record<string, unknown>>;
    };
    const [first, ...rest] = body.json;
    const pinned = first ? [{ ...first, modelProvider: "openrouter", modelId: firstModel }] : [];
    await route.fulfill({ response, json: { ...body, json: [...pinned, ...rest] } });
  });
  await page.reload();
  await openUserSettings(page, "models");
  const bots = page.getByTestId("space-bots-model");
  await expect(bots).toHaveText("1");
  await captureScreenshot(page, testInfo, "model-settings-cleanup-6-bot-own-model");
  await bots.click();
  await expect(page.getByRole("button", { name: "Use main model", exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "model-settings-cleanup-7-bot-own-model-open");
});

function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("error", reject);
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(new Error(`fake /v1/chat/completions got a non-JSON body: ${String(error)}`));
      }
    });
  });
}

async function fulfillWithoutModelStep(route: Route) {
  const response = await route.fetch();
  const body = (await response.json()) as {
    json: Record<string, unknown>;
  };
  await route.fulfill({ response, json: { ...body, json: { ...body.json, needsModel: false } } });
}

test("connects, lists, and uses an OpenAI-compatible endpoint", async ({ page }, testInfo) => {
  const completionBodies: Array<Record<string, unknown>> = [];

  const completionHeaders: Array<string | string[] | undefined> = [];

  const server = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: LOCAL_MODEL_ID },
            { id: SECOND_MODEL_ID },
            ...Array.from({ length: 9 }, (_, index) => ({ id: `fixture-extra-${index}` })),
          ],
        }),
      );
      return;
    }
    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      try {
        completionBodies.push(await readJsonBody(request));
        completionHeaders.push(request.headers["x-session"]);
      } catch {
        response.writeHead(400, { "content-type": "text/plain" });
        response.end("Invalid completion request");
        return;
      }
      response.writeHead(200, {
        "cache-control": "no-cache",
        connection: "keep-alive",
        "content-type": "text/event-stream",
      });
      const created = Math.floor(Date.now() / 1000);
      response.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-rakazo-e2e",
          object: "chat.completion.chunk",
          created,
          model: LOCAL_MODEL_ID,
          choices: [
            {
              index: 0,
              delta: { role: "assistant", content: LOCAL_MODEL_REPLY },
              finish_reason: null,
            },
          ],
        })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-rakazo-e2e",
          object: "chat.completion.chunk",
          created,
          model: LOCAL_MODEL_ID,
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 4, completion_tokens: 6, total_tokens: 10 },
        })}\n\n`,
      );
      response.end("data: [DONE]\n\n");
      return;
    }
    response.writeHead(404);
    response.end();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const address = server.address() as AddressInfo;
    const baseUrl = process.env.E2E_COMPATIBLE_FIXTURE_URL ?? `http://127.0.0.1:${address.port}/v1`;
    const stamp = Date.now();
    const userName = `Local model ${stamp}`;
    // The pi runtime asks for a model before onboarding finishes; this test connects
    // the fake endpoint from settings instead, so skip that step on the client.
    const skipModelStep = process.env.AGENT_RUNTIME === "pi";
    if (skipModelStep) await page.route("**/rpc/me", fulfillWithoutModelStep);
    await signup(page, `local-model-${stamp}@rakazo.test`, "password12", userName);
    await completeOnboarding(page);
    if (skipModelStep) await page.unroute("**/rpc/me", fulfillWithoutModelStep);
    await openUserSettings(page, "models");
    await page.getByRole("button", { name: "Add provider", exact: true }).click();
    const providerSearch = page.getByRole("combobox", { name: "Add provider", exact: true });
    await expect(providerSearch).toBeVisible();
    await providerSearch.fill("compatible");
    await captureScreenshot(page, testInfo, "add-provider-list-search");
    await providerSearch.press("Escape");
    await openModelConnection(page, "OpenAI-compatible");
    await page.getByLabel("OpenAI-compatible server URL").fill(baseUrl);
    await page.getByLabel("Model id").fill("manual-model-not-listed");
    await expect(page.getByLabel("Model id")).toHaveValue("manual-model-not-listed");
    await expect(
      page.getByText("The server didn’t list this model.", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Use a found model" }).click();
    const discoveredModels = page.getByRole("combobox", { name: "Models from server" });
    await expect(discoveredModels).toHaveText(LOCAL_MODEL_ID);
    await chooseOption(discoveredModels, "Other model…");
    await expect(page.getByLabel("Model id")).toBeVisible();
    await page.getByRole("button", { name: "Use a found model" }).click();
    await expect(discoveredModels).toHaveText(LOCAL_MODEL_ID);
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await captureScreenshot(page, testInfo, "openai-compatible-model-discovery");
    const enabledModels = page.getByRole("button", { name: "Enabled models", exact: true });
    await enabledModels.click();
    const modelSearch = page.getByRole("textbox", { name: "Search models", exact: true });
    await expect(modelSearch).toBeVisible();
    await captureScreenshot(page, testInfo, "compatible-model-list-search");
    await modelSearch.fill("fixture-extra-8");
    await expect(page.getByText("1 selected model is hidden by your search.")).toBeVisible();
    await captureScreenshot(page, testInfo, "compatible-model-list-search-filtered");
    await modelSearch.fill("");
    await expect(page.getByRole("checkbox", { name: LOCAL_MODEL_ID })).toBeChecked();
    await page.getByRole("checkbox", { name: SECOND_MODEL_ID }).check();
    await enabledModels.click();
    await expect(modelSearch).toBeHidden();
    await page.getByText("Advanced", { exact: true }).click();
    await page.getByRole("button", { name: "Add header", exact: true }).press("Enter");
    await page.getByRole("textbox", { name: "Header name", exact: true }).fill("x-session");
    await page.getByLabel("Header value", { exact: true }).fill("fake-session-secret");
    await captureScreenshot(page, testInfo, "openai-compatible-header-edit");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modelConnectionDialog(page, "OpenAI-compatible")).toBeHidden();
    await pickReopenedModel(page);
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
    await expect(page.getByTestId("model-role-main").getByTestId("model-role-row-1")).toContainText(
      LOCAL_MODEL_ID,
    );
    await captureScreenshot(page, testInfo, "openai-compatible-connected");
    // A model's own settings open from its row: this endpoint's model thinks.
    await page
      .getByTestId("model-role-main")
      .getByTestId("model-role-row-1")
      .getByRole("button", { name: / options$/ })
      .click();
    await page.getByRole("menuitem", { name: "Manage model", exact: true }).click();
    const modelSettings = page.getByTestId("model-settings-page");
    await expect(modelSettings).toContainText(LOCAL_MODEL_ID);
    await chooseOption(
      modelSettings.getByRole("combobox", { name: "Thinking", exact: true }),
      "Max",
    );
    await modelSettings.getByLabel("Context limit").fill("200000");
    await modelSettings.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modelSettings.getByText("Saved.", { exact: true })).toBeVisible();
    await captureScreenshot(page, testInfo, "model-settings-page");
    await modelSettings.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Close model settings" }).click();
    await openUserSettings(page, "models");
    const saved = await manageModelConnection(page, "OpenAI-compatible");
    await captureScreenshot(page, testInfo, "model-provider-models");
    await saved.getByRole("button", { name: "Enabled models", exact: true }).click();
    await expect(saved.getByRole("checkbox", { name: SECOND_MODEL_ID })).toBeChecked();
    await captureScreenshot(page, testInfo, "openai-compatible-multi-model");
    await saved.getByText("Advanced", { exact: true }).click();
    await expect(saved.getByRole("textbox", { name: "Header name", exact: true })).toHaveValue(
      "x-session",
    );
    await expect(saved.getByLabel("Header value", { exact: true })).toHaveValue("");
    await saved.getByRole("group", { name: "Headers", exact: true }).scrollIntoViewIfNeeded();
    await captureScreenshot(page, testInfo, "openai-compatible-header-saved");
    const savedCredentials = await rpc<
      Array<{
        modelId?: string;
        enabledModelIds?: string[];
      }>
    >(page, "models/credentials", {});
    expect(
      savedCredentials.find((entry) => entry.modelId === LOCAL_MODEL_ID)?.enabledModelIds,
    ).toEqual([LOCAL_MODEL_ID, SECOND_MODEL_ID]);
    await saved.getByLabel("OpenAI-compatible server URL").fill("");
    await expect(saved.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await saved.getByLabel("OpenAI-compatible server URL").fill(baseUrl);
    await expect(saved.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await saved.getByRole("button", { name: "Back", exact: true }).click();
    await expect(saved).toBeHidden();
    await page.getByRole("button", { name: "Close model settings" }).click();
    await openBotSettings(page);
    const settings = page.getByTestId("bot-settings");
    // The bot follows the Space default, so its model row names and checks the endpoint's model.
    const modelRow = settings.getByRole("button", { name: /^Model/ });
    await expect(modelRow).toContainText(LOCAL_MODEL_ID);
    await modelRow.click();
    const localModel = page.getByRole("option", { name: LOCAL_MODEL_ID });
    await expect(localModel).toHaveAttribute("data-checked", "true");
    await expect(page.getByRole("option", { name: SECOND_MODEL_ID })).toBeVisible();
    await captureScreenshot(page, testInfo, "openai-compatible-model-picker");
    await page.keyboard.press("Escape");
    await expect(localModel).toBeHidden();
    const botSaved = page.waitForResponse(
      (response) => response.url().includes("/rpc/bots/update") && response.ok(),
    );
    // A bot that picks no level shows the one the model's settings chose.
    const thinking = settings.getByRole("combobox", { name: "Thinking", exact: true });
    await expect(thinking).toHaveText("Max");
    await chooseOption(thinking, "High");
    await botSaved;
    if (process.env.AGENT_RUNTIME === "pi") {
      const composer = page.getByPlaceholder(/Message/);
      await composer.fill("Reply with the endpoint verification message.");
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("transcript").getByText(LOCAL_MODEL_REPLY)).toBeVisible({
        timeout: 30000,
      });
      await captureScreenshot(page, testInfo, "openai-compatible-response");
      expect(completionBodies.length).toBeGreaterThan(0);
      expect(completionHeaders.at(-1)).toBe("fake-session-secret");
      expect(completionBodies.at(-1)).toMatchObject({
        model: LOCAL_MODEL_ID,
        reasoning_effort: "high",
      });
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("model settings connect, replace, and cancel provider authentication", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  const userName = `Models ${stamp}`;
  await signup(page, `models-${stamp}@rakazo.test`, "password12", userName);
  await completeOnboarding(page);
  await openUserSettings(page, "models");
  await expect(page.getByRole("button", { name: "Close model settings" })).toBeVisible();
  const providerSearch = page.getByPlaceholder("Search providers");
  await providerSearch.fill("scripted");
  await page.getByRole("button", { name: /Scripted/ }).click();
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveText(
    /Scripted runtime/,
  );
  const apiKeyInput = page.getByLabel("API key");
  await expect(apiKeyInput).toHaveAttribute("autocomplete", "new-password");
  await apiKeyInput.fill("fake-scripted-key-one");
  await page.getByText("Advanced", { exact: true }).click();
  await page.getByLabel("Maximum output tokens").fill("8192");
  await captureScreenshot(page, testInfo, "builtin-provider-max-tokens");
  await page.getByRole("button", { name: "Connect API key" }).click();
  await expect(page.getByText(/Connected and using Scripted runtime/)).toBeVisible();
  const connected = await rpc<
    Array<{
      provider: string;
      maxTokens?: number;
    }>
  >(page, "models/credentials", {});
  expect(connected.find((entry) => entry.provider === "scripted")?.maxTokens).toBe(8192);
  // Connecting preserves the open disclosure; only open it if the form remounted.
  const outputLimit = page.getByLabel("Maximum output tokens");
  if (!(await outputLimit.isVisible())) {
    await page.getByText("Advanced", { exact: true }).click();
  }
  await outputLimit.fill("16384");
  await page.getByRole("button", { name: "Save limits", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  const updated = await rpc<
    Array<{
      provider: string;
      maxTokens?: number;
    }>
  >(page, "models/credentials", {});
  expect(updated.find((entry) => entry.provider === "scripted")?.maxTokens).toBe(16384);
  await page.reload();
  await openUserSettings(page, "models");
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveText(
    /Scripted runtime/,
  );
  const storedKey = page.getByLabel("Replace API key");
  await expect(storedKey).toHaveValue("");
  await expect(storedKey).toHaveAttribute("placeholder", "Paste a replacement key");
  await captureScreenshot(page, testInfo, "stored-provider-api-key");
  await page.getByText("Advanced", { exact: true }).click();
  await expect(page.getByLabel("Maximum output tokens")).toHaveValue("16384");
  // Connected providers get their own section with the saved model inline;
  // searching flattens back to one ranked list.
  await providerSearch.fill("");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByText("All providers", { exact: true })).toBeVisible();
  const scriptedRow = page.getByRole("button", { name: /^Scripted/ });
  await expect(scriptedRow).toContainText("Scripted runtime");
  await providerSearch.fill("scripted");
  await expect(page.getByText("All providers", { exact: true })).toBeHidden();
  await expect(page.getByRole("button", { name: /Scripted/ })).toContainText("Connected");
  await page.getByRole("button", { name: /Scripted/ }).click();
  await page.getByLabel("Replace API key").fill("fake-scripted-key-two");
  await page.getByRole("button", { name: "Replace API key" }).click();
  await expect(page.getByText(/Connected and using Scripted runtime/)).toBeVisible();
  const codexCredential = {
    id: "cred-codex",
    provider: "openai-codex",
    label: "ChatGPT Plus/Pro",
    hasKey: false,
    isDefault: false,
    modelId: "gpt-6-luna",
    authKind: "oauth",
  };
  let oauthReady = false;
  let oauthFinished = false;
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: unknown[];
    };
    if (oauthFinished) body.json.push(codexCredential);
    await route.fulfill({ response, body: JSON.stringify(body) });
  });
  await page.route("**/rpc/models/beginOAuth", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        json: {
          loginId: "fake-login",
          provider: "openai-codex",
          mode: "device-code",
          verificationUri: "https://example.com/device",
          userCode: "TEST-CODE",
          expiresInSeconds: 900,
        },
      }),
    });
  });
  await page.route("**/rpc/models/completeOAuth", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ json: { status: oauthReady ? "ready" : "pending" } }),
    });
  });
  await page.route("**/rpc/models/finishOAuth", async (route) => {
    oauthFinished = true;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ json: codexCredential }),
    });
  });
  await page.evaluate(() => {
    window.open = () => null;
  });
  let finishRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("/rpc/models/finishOAuth")) finishRequests += 1;
  });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await providerSearch.fill("openai-codex");
  await page
    .getByRole("button", { name: /ChatGPT Plus\/Pro/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Sign in with ChatGPT Plus\/Pro/ }).click();
  // The popup is blocked (window.open returned null): the card still carries the
  // code, a copy button, the expiry, and a way to abandon the attempt.
  await expect(page.getByText("TEST-CODE")).toBeVisible();
  await expect(page.getByRole("link", { name: "example.com/device" })).toBeVisible();
  await expect(page.getByText(/code expires in about 15 minutes/)).toBeVisible();
  await captureScreenshot(page, testInfo, "oauth-device-code-card");
  await page.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("TEST-CODE");
  const cancelledByButton = page.waitForRequest((request) =>
    request.url().includes("/rpc/models/cancelOAuth"),
  );
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await cancelledByButton;
  await expect(page.getByText("TEST-CODE")).toBeHidden();
  // A canceled attempt leaves sign-in reusable.
  await page.getByRole("button", { name: /Sign in with ChatGPT Plus\/Pro/ }).click();
  await expect(page.getByText("TEST-CODE")).toBeVisible();
  const cancelled = page.waitForRequest((request) =>
    request.url().includes("/rpc/models/cancelOAuth"),
  );
  await providerSearch.fill("scripted");
  await page.getByRole("button", { name: /Scripted/ }).click();
  await cancelled;
  expect(finishRequests).toBe(0);
  await page.getByLabel("Replace API key").fill("fake-scripted-key-three");
  await expect(page.getByRole("button", { name: "Replace API key" })).toBeEnabled();
  await expect(page.getByText("TEST-CODE")).toBeHidden();
  // A finished sign-in relabels the action so re-clicking reads as a reconnect.
  oauthReady = true;
  await providerSearch.fill("openai-codex");
  await page
    .getByRole("button", { name: /ChatGPT Plus\/Pro/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Sign in with ChatGPT Plus\/Pro/ }).click();
  await expect(page.getByText(/Connected and using/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in again", exact: true })).toBeVisible();
  // Disconnect removes the credential and its Connected marker.
  await providerSearch.fill("scripted");
  await page.getByRole("button", { name: /Scripted/ }).click();
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  const confirmDisconnect = page.getByRole("alertdialog");
  await expect(
    confirmDisconnect.getByRole("heading", { name: "Disconnect Scripted?" }),
  ).toBeVisible();
  await confirmDisconnect.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByText(/Disconnected Scripted/)).toBeVisible();
  const afterDisconnect = await rpc<
    Array<{
      provider: string;
    }>
  >(page, "models/credentials", {});
  expect(afterDisconnect.some((entry) => entry.provider === "scripted")).toBe(false);
  await expect(page.getByRole("button", { name: /Scripted/ })).not.toContainText("Connected");
});

test("a deployment default on server credentials says so and keeps an own key optional", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `server-credentials-${stamp}@rakazo.test`, "password12", `Server ${stamp}`);
  await completeOnboarding(page);
  // The E2E deployment runs on a scripted model, so present the active default as one that
  // authenticates from the host, the way an Amazon Bedrock deployment on an AWS role does.
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Record<string, unknown>;
    };
    await route.fulfill({
      response,
      json: {
        ...body,
        json: {
          ...body.json,
          defaultProvider: "amazon-bedrock",
          defaultModel: "eu.anthropic.claude-haiku-4-5-20251001-v1:0",
          hostCredentialProvider: "amazon-bedrock",
          hostCredentialSource: "AWS IAM",
        },
      },
    });
  });
  await openUserSettings(page, "models");
  const serverNote = page.getByText(
    "Uses this server's own AWS IAM credentials to access Amazon Bedrock.",
  );
  const ownKeyDisclosure = page.getByText("Use your own key", { exact: true });
  await expect(serverNote).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect API key" })).toBeHidden();
  await captureScreenshot(page, testInfo, "model-settings-server-credentials");
  await ownKeyDisclosure.click();
  await expect(page.getByRole("button", { name: "Connect API key" })).toBeVisible();
  await expect(serverNote).toBeVisible();
  await ownKeyDisclosure.click();
  await expect(page.getByRole("button", { name: "Connect API key" })).toBeHidden();
  await expect(serverNote).toBeVisible();
});

test("a key connected in another space can replace server credentials for the same model", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `shared-model-${stamp}@rakazo.test`, "password12", "Model Owner");
  await completeOnboarding(page);
  const otherSpace = await rpc<{
    id: string;
  }>(page, "spaces/create", { name: "Other space" });
  const provider = "amazon-bedrock";
  const modelId = "eu.anthropic.claude-haiku-4-5-20251001-v1:0";
  const connected = await page.request.post("/rpc/models/connect", {
    headers: { "x-rakazo-space-id": otherSpace.id },
    data: { json: { provider, modelId, apiKey: "fake-bedrock-key" } },
  });
  expect(connected.ok()).toBe(true);
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Record<string, unknown>;
    };
    // The offline deployment uses Scripted; expose its untouched default as host Bedrock.
    if (body.json.defaultProvider !== provider) {
      Object.assign(body.json, {
        defaultProvider: provider,
        defaultModel: modelId,
        hostCredentialProvider: provider,
        hostCredentialSource: "AWS IAM",
      });
    }
    await route.fulfill({ response, json: body });
  });
  await openUserSettings(page, "models");
  await expect(page.getByRole("combobox", { name: "Model", exact: true })).toHaveText(
    /Claude Haiku/,
  );
  await expect(
    page.getByText("Uses this server's own AWS IAM credentials to access Amazon Bedrock."),
  ).toBeVisible();
  const useModel = page.getByRole("button", { name: "Use this model", exact: true });
  await expect(useModel).toBeVisible();
  const personalBillingNote = page.getByText(
    "Uses your Amazon Bedrock API key. Taskilo does not pay for model usage.",
  );
  await expect(personalBillingNote).toBeHidden();
  await captureScreenshot(page, testInfo, "model-settings-server-credentials-connected-key");
  const saved = page.waitForRequest("**/rpc/models/setDefault");
  await useModel.click();
  const request = await saved;
  expect(request.postDataJSON().json).toMatchObject({ provider, modelId });
  expect(request.headers()["x-rakazo-space-id"]).not.toBe(otherSpace.id);
  await expect(page.getByText(/Now using/)).toBeVisible();
  await expect(useModel).toBeHidden();
  await expect(personalBillingNote).toBeVisible();
  await expect(
    page.getByText("Uses this server's own AWS IAM credentials to access Amazon Bedrock."),
  ).toBeHidden();
  expect(await rpc(page, "me", {})).toMatchObject({
    defaultProvider: provider,
    defaultModel: modelId,
    hostCredentialProvider: null,
  });
});

test("catalog models keep a space default thinking level per saved model", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `catalog-thinking-${stamp}@rakazo.test`, "password12", `Thinking ${stamp}`);
  await completeOnboarding(page);
  await openUserSettings(page, "models");
  const providerSearch = page.getByPlaceholder("Search providers");
  // A non-reasoning provider never shows the control.
  await providerSearch.fill("scripted");
  await page.getByRole("button", { name: /Scripted/ }).click();
  await expect(page.getByRole("combobox", { name: "Thinking", exact: true })).toBeHidden();
  await providerSearch.fill("anthropic");
  await page.getByRole("button", { name: /^Anthropic / }).click();
  await page.getByLabel("API key").fill("fake-anthropic-key");
  await page.getByRole("button", { name: "Connect API key" }).click();
  await expect(page.getByText(/Connected and using/)).toBeVisible();
  const thinking = page.getByRole("combobox", { name: "Thinking", exact: true });
  await expect(thinking).toBeVisible();
  await expect(thinking).toHaveValue("");
  await thinking.selectOption("high");
  await captureScreenshot(page, testInfo, "catalog-model-thinking");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/Now using/)).toBeVisible();
  // The Active model banner surfaces the effective effort while the model can think.
  await expect(page.getByText("Thinking: High", { exact: true })).toBeVisible();
  const credentials = await rpc<
    Array<{
      provider: string;
      thinkingLevel?: string | null;
    }>
  >(page, "models/credentials", {});
  expect(credentials.find((entry) => entry.provider === "anthropic")?.thinkingLevel).toBe("high");
  // The level persists across reloads while the same model stays selected.
  await page.reload();
  await openUserSettings(page, "models");
  await providerSearch.fill("anthropic");
  await page.getByRole("button", { name: /^Anthropic / }).click();
  await expect(page.getByRole("combobox", { name: "Thinking", exact: true })).toHaveValue("high");
  // The stored level is bound to the saved model: staging another model resets the
  // staged level, and saving the new model clears the old level instead of leaking it.
  await page.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: "Claude Opus 4.8", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Thinking", exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Use this model", exact: true }).click();
  await expect(page.getByText(/Now using/)).toBeVisible();
  const updated = await rpc<
    Array<{
      provider: string;
      thinkingLevel?: string | null;
    }>
  >(page, "models/credentials", {});
  expect(updated.find((entry) => entry.provider === "anthropic")?.thinkingLevel).toBeUndefined();
});

test("saves and reloads an ordered backup model list for connected models", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `backup-models-${stamp}@rakazo.test`, "password12", `Backups ${stamp}`);
  await completeOnboarding(page);
  const catalog = await rpc<
    Array<{
      provider: string;
      id: string;
      label: string;
      providerName?: string;
      placeholder?: boolean;
    }>
  >(page, "models/list", {});
  const targets = ["anthropic", "openai"].map((provider) => {
    const model = catalog.find((entry) => entry.provider === provider && !entry.placeholder);
    expect(model, `expected a ${provider} catalog entry`).toBeDefined();
    return model!;
  });
  // Fake credentials exercise the connected-model picker without calling a provider.
  for (const model of targets) {
    await rpc(page, "models/connect", {
      provider: model.provider,
      apiKey: `fake-backup-${model.provider}-key`,
      modelId: model.id,
    });
  }
  const settings = await openUserSettings(page, "models");
  const panel = settings.getByTestId("model-backups");
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Add connected models to use them as backups.")).toBeVisible();
  const picker = panel.getByRole("combobox", { name: "Add connected model" });
  const firstValue = JSON.stringify([targets[0]!.provider, targets[0]!.id]);
  const secondValue = JSON.stringify([targets[1]!.provider, targets[1]!.id]);
  await picker.selectOption(firstValue);
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await picker.selectOption(secondValue);
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  const firstLabel = `${targets[0]!.providerName ?? targets[0]!.provider} · ${targets[0]!.label}`;
  const secondLabel = `${targets[1]!.providerName ?? targets[1]!.provider} · ${targets[1]!.label}`;
  await panel.getByRole("button", { name: `Move ${secondLabel} up` }).click();
  const rows = panel.locator('[data-testid^="model-backup-"]');
  await expect(rows.nth(0)).toContainText(secondLabel);
  await expect(rows.nth(1)).toContainText(firstLabel);
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeInViewport();
  const savedResponse = page.waitForResponse(
    (response) => response.url().includes("/rpc/models/setBackups") && response.ok(),
  );
  await panel.getByRole("button", { name: "Save backups", exact: true }).click();
  await savedResponse;
  await expect(panel.getByText("Backup models saved.")).toBeVisible();
  expect(await rpc(page, "models/backups", {})).toEqual([
    { provider: targets[1]!.provider, modelId: targets[1]!.id },
    { provider: targets[0]!.provider, modelId: targets[0]!.id },
  ]);
  await page.reload();
  const reloadedSettings = await openUserSettings(page, "models");
  const reloadedPanel = reloadedSettings.getByTestId("model-backups");
  await reloadedPanel.scrollIntoViewIfNeeded();
  const reloadedRows = reloadedPanel.locator('[data-testid^="model-backup-"]');
  await expect(reloadedRows.nth(0)).toContainText(secondLabel);
  await expect(reloadedRows.nth(1)).toContainText(firstLabel);
  await reloadedPanel.scrollIntoViewIfNeeded();
  await expect(reloadedPanel).toBeInViewport();
  await testInfo.attach("settings-backup-models-control", {
    body: await reloadedPanel.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  });
  await captureScreenshot(page, testInfo, "settings-backup-models-order");
  await reloadedPanel.getByRole("button", { name: `Remove ${firstLabel}` }).click();
  const removalResponse = page.waitForResponse(
    (response) => response.url().includes("/rpc/models/setBackups") && response.ok(),
  );
  await reloadedPanel.getByRole("button", { name: "Save backups", exact: true }).click();
  await removalResponse;
  expect(await rpc(page, "models/backups", {})).toEqual([
    { provider: targets[1]!.provider, modelId: targets[1]!.id },
  ]);
});

test("a rejected subscription sign-in asks to sign in again", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `reconnect-${stamp}@rakazo.test`, "password12", "Reconnect Preview");
  await completeOnboarding(page);
  await page.route("**/rpc/models/credentials", (route) =>
    route.fulfill({
      json: {
        json: [
          {
            id: "cred-claude",
            provider: "anthropic",
            label: "Anthropic",
            hasKey: false,
            isDefault: true,
            authKind: "oauth",
            reconnectRequired: true,
          },
          {
            id: "cred-api-key",
            provider: "anthropic",
            label: "Anthropic",
            hasKey: true,
            isDefault: false,
            authKind: "api_key",
          },
        ],
      },
    }),
  );
  await openUserSettings(page, "models");
  await expect(page.getByTestId("model-provider-cred-claude")).toContainText("Sign in again");
  await expect(page.getByTestId("model-provider-cred-claude")).toContainText("Claude subscription");
  const apiKey = page.getByTestId("model-provider-cred-api-key");
  await expect(apiKey).toContainText("Anthropic");
  await expect(apiKey).not.toContainText("Claude subscription");
  await captureScreenshot(page, testInfo, "model-settings-reconnect-required");
  // The connection's page offers sign-in only because it expired; rename and disconnect end it.
  await page.getByTestId("model-provider-cred-claude").getByRole("button").click();
  const connection = page.getByTestId("model-provider-page");
  await expect(
    connection.getByRole("heading", { name: "Claude subscription", exact: true }),
  ).toBeVisible();
  await expect(connection.getByRole("button", { name: "Sign in again" })).toBeVisible();
  await expect(connection.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await expect(connection.getByRole("button", { name: "Test connection" })).toHaveCount(0);
  await captureScreenshot(page, testInfo, "model-connection-page");
  // Disconnecting says what goes with the connection before it asks.
  await page.route("**/rpc/models/disconnectPreview", (route) =>
    route.fulfill({
      json: {
        json: {
          mainModel: true,
          otherChoice: false,
          usedBy: ["Inbox", "Morning digest"],
          usedByTotal: 2,
        },
      },
    }),
  );
  await connection.getByRole("button", { name: "Disconnect" }).click();
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText(
    "Reconnecting will not restore the main model choice that uses this connection.",
  );
  await expect(question).toContainText("Inbox, Morning digest may stop until you reconnect.");
  await captureScreenshot(page, testInfo, "model-disconnect-warning");
  await question.getByRole("button", { name: "Cancel" }).click();
});

test("a refused private model server names the setting that allows it", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `private-model-${stamp}@rakazo.test`, "password12", "Private Model Preview");
  await completeOnboarding(page);
  // The e2e server allows private endpoints, so replay the refusal a default install sends.
  const message =
    "Private model endpoints need MCP_ALLOW_PRIVATE_ENDPOINT=true on the API and worker.";
  await page.route("**/rpc/models/probeOpenAiCompatible", (route) =>
    route.fulfill({
      status: 400,
      json: { json: { defined: false, code: "BAD_REQUEST", status: 400, message } },
    }),
  );
  await openUserSettings(page, "models");
  const dialog = await openModelConnection(page, "OpenAI-compatible");
  await dialog.getByLabel("OpenAI-compatible server URL").fill("http://192.168.1.20:1234/v1");
  await expect(dialog.getByText(message, { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "openai-compatible-private-endpoint-refused");
});

test("project-scoped model connection keeps its routing after reopening", async ({
  page,
}, testInfo) => {
  await signup(page, `model-project-${Date.now()}@rakazo.test`, "password12", "Model Preview");
  await completeOnboarding(page);
  await openUserSettings(page, "models");
  const dialog = await openModelConnection(page, "Google Vertex AI");
  await expect(dialog.getByLabel("Project ID", { exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Region", { exact: true })).toHaveValue("global");
  await dialog.getByLabel("Project ID", { exact: true }).fill("example-project");
  await dialog.getByLabel("API key", { exact: true }).fill("fake-vertex-api-key");
  await captureScreenshot(page, testInfo, "model-project-connection");
  await dialog.getByRole("button", { name: "Connect API key", exact: true }).click();
  await expect(dialog).toBeHidden();
  const credentials = await rpc<
    Array<{
      provider: string;
      projectId?: string;
      region?: string;
    }>
  >(page, "models/credentials", {});
  expect(credentials.find((credential) => credential.provider === "google-vertex")).toMatchObject({
    projectId: "example-project",
    region: "global",
  });
  await pickReopenedModel(page, "Gemini 4 Hydrogen");
  const saved = await manageModelConnection(page, "Google Vertex AI");
  await expect(saved.getByLabel("Project ID", { exact: true })).toHaveValue("example-project");
  await expect(saved.getByLabel("Region", { exact: true })).toHaveValue("global");
});

test("model funding connections", async ({ page }, testInfo) => {
  const stamp = Date.now();
  await signup(page, `model-funding-${stamp}@rakazo.test`, "password12", "Model Settings");
  await completeOnboarding(page);
  const model = {
    provider: "example",
    providerName: "Example",
    id: "reasoning-example",
    label: "Reasoning model",
    billing: "",
    creditOfferingId: "offering-example",
  };
  let settings: ModelRoleSettings = {
    primary: { provider: model.provider, modelId: model.id, credentialId: "personal-example" },
    backups: [],
  };
  await page.route("**/rpc/models/credentials", (route) =>
    route.fulfill({
      json: {
        json: [
          {
            id: "personal-example",
            provider: model.provider,
            label: "Personal",
            hasKey: true,
            isDefault: true,
          },
        ],
      },
    }),
  );
  await page.route("**/rpc/models/forRole", (route) => route.fulfill({ json: { json: [model] } }));
  await page.route("**/rpc/models/role", (route) => route.fulfill({ json: { json: settings } }));
  await page.route("**/rpc/models/setRole", async (route) => {
    const { json } = route.request().postDataJSON() as {
      json: Partial<ModelRoleSettings>;
    };
    settings = { ...settings, ...json };
    await route.fulfill({ json: { json: settings } });
  });
  await page.reload();
  await openUserSettings(page, "models");
  const main = page.getByTestId("model-role-main");
  await main.getByRole("button", { name: "Change Reasoning model", exact: true }).click();
  await expect(page.locator("[cmdk-group]").filter({ hasText: "Taskilo credits" })).toBeVisible();
  await captureScreenshot(page, testInfo, "model-funding-connections-picker");
  await page
    .locator("[cmdk-group]")
    .filter({ hasText: "Taskilo credits" })
    .getByRole("option", { name: "Reasoning model", exact: true })
    .click();
  await expect(main.getByTestId("model-role-row-1")).toContainText("Taskilo credits");
  expect(settings.primary).toEqual({
    provider: model.provider,
    modelId: model.id,
    creditOfferingId: model.creditOfferingId,
  });
  await captureScreenshot(page, testInfo, "model-funding-connections-credits");
  await main.getByRole("button", { name: "Change Reasoning model", exact: true }).click();
  await page
    .locator("[cmdk-group]")
    .filter({ hasText: "Example (Personal)" })
    .getByRole("option", { name: "Reasoning model", exact: true })
    .click();
  await expect(main.getByTestId("model-role-row-1")).toContainText("Example (Personal)");
  expect(settings.primary).toEqual({
    provider: model.provider,
    modelId: model.id,
    credentialId: "personal-example",
  });
});

test("image and video models are chosen from the connections that make them", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `media-models-${stamp}@rakazo.test`, "password12", "Media Models");
  await completeOnboarding(page);
  // A media-capable key connection, without a real key or the provider's live catalog.
  await page.route("**/rpc/models/credentials", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: unknown[];
    };
    await route.fulfill({
      response,
      json: {
        json: [
          ...body.json,
          {
            id: "media-key",
            provider: "openrouter",
            label: "OpenRouter",
            hasKey: true,
            isDefault: false,
          },
        ],
      },
    });
  });
  const option = (modelId: string, label: string) => ({
    credentialId: "media-key",
    modelId,
    label,
    provider: "openrouter",
    connectionLabel: "OpenRouter",
  });
  let view: MediaModelsView = {
    image: {
      options: [
        option("openai/gpt-image-2", "OpenAI: GPT Image 2"),
        option("google/gemini-2.5-flash-image", "Google: Gemini 2.5 Flash Image"),
      ],
      selected: { credentialId: "media-key", modelId: "openai/gpt-image-2" },
    },
    video: {
      options: [option("openai/sora-2", "OpenAI: Sora 2")],
      selected: { credentialId: "media-key", modelId: "openai/sora-2" },
    },
  };
  await page.route("**/rpc/models/media", (route) => route.fulfill({ json: { json: view } }));
  await page.route("**/rpc/models/setMedia", async (route) => {
    const { json } = route.request().postDataJSON() as {
      json: {
        role: "image" | "video";
        credentialId: string;
        modelId: string;
      };
    };
    view = {
      ...view,
      [json.role]: {
        ...view[json.role],
        selected: { credentialId: json.credentialId, modelId: json.modelId },
      },
    };
    await route.fulfill({ json: { json: view } });
  });
  await page.reload();
  await openUserSettings(page, "models");
  const image = page.getByRole("button", { name: "Change Image model" });
  await expect(image).toHaveText("OpenAI: GPT Image 2OpenRouter");
  await expect(page.getByRole("button", { name: "Change Video model" })).toHaveText(
    "OpenAI: Sora 2OpenRouter",
  );
  await image.click();
  await page.getByRole("option", { name: "Google: Gemini 2.5 Flash Image" }).click();
  await expect(image).toHaveText("Google: Gemini 2.5 Flash ImageOpenRouter");
  expect(view.image.selected).toEqual({
    credentialId: "media-key",
    modelId: "google/gemini-2.5-flash-image",
  });
  await page.getByTestId("model-role-video").scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "model-settings-media-models");
});

test("an approval default the deployment pays for reads as included", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signup(page, `approval-included-${stamp}@rakazo.test`, "password12", "Model Settings");
  await completeOnboarding(page);
  await rpc(page, "autoReview/set", { mode: "auto", scope: "account" });
  const included = {
    provider: "example",
    providerName: "Example",
    id: "reviewer-example",
    label: "Reviewer",
    billing: "",
    protocol: "decisions" as const,
  };
  const other = {
    provider: "example",
    providerName: "Example",
    id: "judge-example",
    label: "Judge",
    billing: "",
    creditOfferingId: "offering-example",
  };
  let settings: ModelRoleSettings = { primary: null, backups: [] };
  const view = () => ({
    ...settings,
    deploymentPrimary: { provider: included.provider, modelId: included.id },
    deploymentIncluded: true,
  });
  const approval = (route: Route) =>
    (
      route.request().postDataJSON() as {
        json: {
          role: string;
        };
      }
    ).json.role === "approval";
  await page.route("**/rpc/models/forRole", (route) =>
    approval(route) ? route.fulfill({ json: { json: [included, other] } }) : route.continue(),
  );
  await page.route("**/rpc/models/role", (route) =>
    approval(route) ? route.fulfill({ json: { json: view() } }) : route.continue(),
  );
  await page.route("**/rpc/models/setRole", async (route) => {
    if (!approval(route)) return route.continue();
    const { json } = route.request().postDataJSON() as {
      json: Partial<ModelRoleSettings>;
    };
    settings = { ...settings, ...json };
    await route.fulfill({ json: { json: view() } });
  });
  await page.reload();
  await openUserSettings(page, "models");
  const section = page.getByTestId("model-role-approval");
  await expect(section.getByTestId("model-role-default")).toHaveText("ReviewerIncluded");
  await captureScreenshot(page, testInfo, "model-settings-approval-included");
  await section.getByRole("button", { name: "Change Approval model", exact: true }).click();
  await page.getByRole("option", { name: "Judge", exact: true }).click();
  await expect(section.getByTestId("model-role-row-1")).toContainText("Judge");
  await section.getByRole("button", { name: "Change Judge", exact: true }).click();
  const back = page.getByRole("option").filter({ hasText: "Reviewer" });
  await expect(back).toHaveText("ReviewerIncluded");
  await captureScreenshot(page, testInfo, "model-settings-approval-included-picker");
  await back.click();
  await expect(section.getByTestId("model-role-default")).toHaveText("ReviewerIncluded");
  expect(settings.primary).toBeNull();
});

test("a device-code sign-in shows its setup before issuing the code", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Record<string, unknown>;
    };
    body.json.needsModel = true;
    body.json.needsSignupSurvey = false;
    await route.fulfill({ response, json: body });
  });
  let codesIssued = 0;
  await page.route("**/rpc/models/beginOAuth", (route) => {
    codesIssued += 1;
    return route.fulfill({
      json: {
        json: {
          mode: "device-code",
          loginId: "login-e2e",
          provider: "openai-codex",
          verificationUri: "https://auth.example.test/device",
          userCode: "TI9B-J5KAM",
          expiresInSeconds: 900,
        },
      },
    });
  });
  await page.route("**/rpc/models/completeOAuth", (route) =>
    route.fulfill({ json: { json: { status: "pending" } } }),
  );
  await signup(page, `device-code-${stamp}@rakazo.test`, "password12", "Device Code Preview");
  await chooseOption(page.getByLabel("Provider", { exact: true }), "ChatGPT subscription");
  await expect(
    page.getByText("Turn on device code sign-in in ChatGPT security settings"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open settings" })).toHaveAttribute(
    "href",
    "https://chatgpt.com/#settings/Security",
  );
  await expect(page.getByText("Workspace accounts need an admin to turn this on.")).toBeVisible();
  // The setting comes first, so the code's clock starts only once the person is ready.
  expect(codesIssued).toBe(0);
  await captureScreenshot(page, testInfo, "onboarding-device-code-setup");
  const opened = page.waitForEvent("popup", { timeout: 1000 }).catch(() => null);
  await page.getByRole("button", { name: "Sign in with ChatGPT" }).click();
  await expect(page.getByText("TI9B-J5KAM")).toBeVisible();
  // The page opens only when the person asks, so they never land there without the code.
  expect(await opened).toBeNull();
  await expect(page.getByRole("link", { name: "Copy code and open" })).toHaveAttribute(
    "href",
    "https://auth.example.test/device",
  );
  await captureScreenshot(page, testInfo, "onboarding-device-code-sign-in");
});

test("a pasted-code sign-in opens its page from a click and then takes the code", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await page.route("**/rpc/me", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as {
      json: Record<string, unknown>;
    };
    body.json.needsModel = true;
    body.json.needsSignupSurvey = false;
    await route.fulfill({ response, json: body });
  });
  await page.route("**/rpc/models/beginOAuth", (route) =>
    route.fulfill({
      json: {
        json: {
          mode: "auth-url",
          loginId: "login-e2e",
          provider: "anthropic",
          verificationUri: "https://auth.example.test/oauth/authorize?state=e2e",
          expiresInSeconds: 900,
        },
      },
    }),
  );
  await page.route("**/rpc/models/completeOAuth", (route) =>
    route.fulfill({ json: { json: { status: "pending" } } }),
  );
  await signup(page, `paste-code-${stamp}@rakazo.test`, "password12", "Paste Code Preview");
  await chooseOption(page.getByLabel("Provider", { exact: true }), "Claude subscription");
  await page.getByRole("button", { name: "Sign in with Claude" }).click();
  const open = page.getByRole("link", { name: "Open auth.example.test" });
  await expect(open).toHaveAttribute("href", "https://auth.example.test/oauth/authorize?state=e2e");
  await expect(page.getByRole("textbox", { name: "Code from auth.example.test" })).toBeVisible();
  // A grey Continue still shows there is a step after signing in.
  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeVisible();
  await expect(next).toBeDisabled();
  await captureScreenshot(page, testInfo, "onboarding-paste-code-sign-in");
});
