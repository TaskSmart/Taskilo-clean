import { expect, test } from "@playwright/test";
import type { Me, ModelCredential, ModelRoleView, Space } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test("model defaults follow the account until a Space keeps its own list", async ({
  page,
}, testInfo) => {
  await signup(page, `model-scope-${Date.now()}@rakazo.test`, "password12", "Models test");
  await completeOnboarding(page);
  const first = await rpc<Me>(page, "me", {});
  const connection = await rpc<ModelCredential>(page, "models/connect", {
    provider: "openai-compatible",
    label: "Local models",
    baseUrl: "http://127.0.0.1:19/v1",
    modelId: "alpha",
    enabledModelIds: ["alpha", "beta"],
  });
  const other = await rpc<Space>(page, "spaces/create", { name: "Second Space" });
  async function inSpace<T>(spaceId: string, procedure: string, input: unknown): Promise<T> {
    const response = await page.request.post(`/rpc/${procedure}`, {
      headers: { "x-rakazo-space-id": spaceId },
      data: { json: input },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).json as T;
  }
  expect((await inSpace<Me>(other.id, "me", {})).defaultModel).toBe("alpha");
  const settings = await openUserSettings(page, "models");
  const approval = settings.getByRole("region", { name: "Approval models", exact: true });
  await approval
    .getByLabel("Approval model", { exact: true })
    .selectOption(JSON.stringify(["openai-compatible", "alpha", connection.id]));
  await expect
    .poll(
      async () =>
        (await inSpace<ModelRoleView>(first.spaceId, "models/role", { role: "approval" })).primary
          ?.credentialId,
    )
    .toBe(connection.id);
  await approval
    .getByLabel("Add approval fallback")
    .selectOption(JSON.stringify(["openai-compatible", "beta", connection.id]));
  await expect
    .poll(async () =>
      (await inSpace<ModelRoleView>(other.id, "models/role", { role: "approval" })).backups.map(
        (choice) => choice.modelId,
      ),
    )
    .toEqual(["beta"]);
  await approval.scrollIntoViewIfNeeded();
  await captureScreenshot(page, testInfo, "approval-model-connections");
  const override = settings.getByRole("checkbox", { name: "Use different models in this Space" });
  await expect(override).not.toBeChecked();
  await override.click();
  await expect(override).toBeChecked();
  await expect(override).toBeEnabled();
  await captureScreenshot(page, testInfo, "model-space-override");
  await inSpace(other.id, "models/setDefault", {
    provider: "openai-compatible",
    modelId: "beta",
    credentialId: connection.id,
  });
  expect((await inSpace<Me>(first.spaceId, "me", {})).defaultModel).toBe("alpha");
  expect((await inSpace<Me>(other.id, "me", {})).defaultModel).toBe("beta");
  const third = await inSpace<Space>(first.spaceId, "spaces/create", { name: "Third Space" });
  expect((await inSpace<Me>(third.id, "me", {})).defaultModel).toBe("beta");
  await override.click();
  await expect(override).not.toBeChecked();
  await expect(override).toBeEnabled();
  expect((await inSpace<Me>(first.spaceId, "me", {})).defaultModel).toBe("beta");
  expect(
    (await inSpace<ModelCredential[]>(first.spaceId, "models/credentials", {})).find(
      (item) => item.id === connection.id,
    )?.isDefault,
  ).toBe(true);
});
