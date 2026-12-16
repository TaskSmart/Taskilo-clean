import { expect, test } from "@playwright/test";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`daily check-in preference persists (${variant})`, async ({ page }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `daily-check-ins-${variant}-${Date.now()}@example.test`,
      "password12",
      "Check-in fixture",
    );
    await completeOnboarding(page);
    const botId = activeBotId(page);
    const bot = await rpc<{ name: string; dailyCheckIns: boolean }>(page, "bots/get", { botId });
    expect(bot.dailyCheckIns).toBe(false);
    const open = async () => {
      const settings = page.getByTestId("bot-settings");
      if (!(await settings.isVisible()))
        await page.locator("main").getByRole("button", { name: bot.name, exact: true }).click();
      const advanced = settings.getByTestId("bot-settings-advanced");
      if (!(await advanced.evaluate((element) => (element as HTMLDetailsElement).open)))
        await advanced.locator("summary").click();
      const toggle = settings.getByRole("switch", { name: "Daily check-ins", exact: true });
      await toggle.scrollIntoViewIfNeeded();
      await expect(toggle).toBeVisible();
      return toggle;
    };
    let toggle = await open();
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect
      .poll(
        async () =>
          (await rpc<{ dailyCheckIns: boolean }>(page, "bots/get", { botId })).dailyCheckIns,
      )
      .toBe(true);
    await captureScreenshot(page, testInfo, `daily-check-ins-${variant}`);
    await page.getByRole("button", { name: "Close panel", exact: true }).click();
    await expect(page.getByTestId("bot-settings")).toBeHidden();
    await page.reload();
    toggle = await open();
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect
      .poll(
        async () =>
          (await rpc<{ dailyCheckIns: boolean }>(page, "bots/get", { botId })).dailyCheckIns,
      )
      .toBe(false);
  });
}
