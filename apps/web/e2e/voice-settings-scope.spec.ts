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
  const other = await rpc<Space>(page, "spaces/create", { name: "Voice settings second Space" });
  const { spaces } = await rpc<{ spaces: Space[] }>(page, "spaces/list", {});
  const current = spaces.find((space) => space.id === first.spaceId)!;
  const settings = await openUserSettings(page);
  await settings.getByTestId("settings-nav-spaces").click();
  await settings.getByRole("button", { name: `Manage ${current.name}`, exact: true }).click();
  const voice = settings.getByTestId("space-setting-voice");
  const customize = voice.getByRole("button", { name: "Customize Voice" });
  const reset = voice.getByRole("button", { name: "Use account settings for Voice" });
  await customize.click();
  await expect(reset).toBeEnabled();
  expect(await rpc(page, "spaceSettings/overrides", {})).toContain("voice");
  await captureScreenshot(page, testInfo, "voice-space-override");

  const response = await page.request.post("/rpc/spaceSettings/overrides", {
    headers: { "x-rakazo-space-id": other.id },
    data: { json: {} },
  });
  expect(response.ok()).toBe(true);
  expect((await response.json()).json).not.toContain("voice");
  expect((await rpc<Me>(page, "me", {})).spaceId).toBe(first.spaceId);
  await reset.click();
  await expect(customize).toBeEnabled();
  expect(await rpc(page, "spaceSettings/overrides", {})).not.toContain("voice");
});
