import { expect, test } from "@playwright/test";
import type { Me, Space } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

test("voice settings inherit from the account unless this Space keeps its own copy", async ({
  page,
}, testInfo) => {
  await signup(page, `voice-scope-${Date.now()}@rakazo.test`, "password12", "Voice test");
  await completeOnboarding(page);
  const first = await rpc<Me>(page, "me", {});
  const settings = await openUserSettings(page, "voice");
  const override = settings.getByRole("checkbox", {
    name: "Use different voice settings in this Space",
  });
  await expect(override).not.toBeChecked();
  await expect(override).toBeEnabled();
  await override.click();
  await expect(override).toBeChecked();
  await expect(override).toBeEnabled();
  expect(await rpc(page, "voice/settings", {})).toEqual({ spaceOverride: true });
  await captureScreenshot(page, testInfo, "voice-space-override");
  const other = await rpc<Space>(page, "spaces/create", { name: "Voice settings second Space" });
  const response = await page.request.post("/rpc/voice/settings", {
    headers: { "x-rakazo-space-id": other.id },
    data: { json: {} },
  });
  expect(response.ok()).toBe(true);
  expect((await response.json()).json).toEqual({ spaceOverride: false });
  expect((await rpc<Me>(page, "me", {})).spaceId).toBe(first.spaceId);
  await override.click();
  await expect(override).not.toBeChecked();
  await expect(override).toBeEnabled();
  expect(await rpc(page, "voice/settings", {})).toEqual({ spaceOverride: false });
});
