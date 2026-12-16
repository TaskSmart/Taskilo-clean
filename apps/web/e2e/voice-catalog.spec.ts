import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { VoiceCredential } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  openUserSettings,
  rpc,
  signup,
} from "./helpers/helpers";

// Disposable API only: api.fish.audio responses must come from the local fixture.
// No provider network, recording, synthesis, or playback is part of this acceptance.
test.skip(
  process.env.TASKILO_VOICE_CATALOG_ACCEPTANCE !== "1",
  "Requires simulated voice catalog setup",
);
for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`voice language filtering retains owned and selected voices (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `voice-catalog-${randomUUID()}@example.test`,
      "password12",
      "Voice catalog fixture",
    );
    await completeOnboarding(page);
    async function settings() {
      if (variant === "narrow-dark")
        await page.getByRole("button", { name: "Open navigation", exact: true }).click();
      const panel = await openUserSettings(page, "voice");
      if (variant === "narrow-dark")
        await panel
          .getByRole("combobox", { name: "Provider", exact: true })
          .selectOption("fish-audio");
      else await panel.getByRole("button", { name: /Fish Audio/ }).click();
      return panel;
    }
    let panel = await settings();
    await expect(panel.getByLabel("Voice language", { exact: true })).toHaveCount(0);
    await panel.getByLabel("API key", { exact: true }).fill("fake-catalog-key");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const language = panel.getByRole("combobox", { name: "Voice language", exact: true });
    const voice = panel.getByRole("combobox", { name: "Voice", exact: true });
    await expect(language).toBeEnabled();
    await voice.selectOption("public-en");
    await expect(voice).toBeEnabled();
    const before = await rpc<VoiceCredential[]>(page, "voice/credentials", {});
    await language.selectOption("de");
    await expect(language).toBeEnabled();
    await expect(voice).toHaveValue("public-en");
    await expect(voice.locator("option")).toHaveText([
      "public-en",
      "Owned fixture",
      "German fixture",
    ]);
    expect(await rpc(page, "voice/credentials", {})).toEqual(before);
    await expect(panel.getByLabel("API key", { exact: true })).toHaveValue("");
    expect(JSON.stringify(before)).not.toContain("fake-catalog-key");
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await captureScreenshot(page, testInfo, `voice-catalog-${variant}`);
    await language.selectOption("");
    await expect(voice.locator("option")).toHaveText(["Owned fixture", "English fixture"]);
    await page.reload();
    panel = await settings();
    await expect(panel.getByRole("combobox", { name: "Voice", exact: true })).toHaveValue(
      "public-en",
    );
    await expect(panel.getByRole("combobox", { name: "Voice language", exact: true })).toHaveValue(
      "",
    );
  });
}
