import { expect, test } from "@playwright/test";
import type { Bot, Group } from "@rakazo/contracts";
import {
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`personal chat snooze persists, searches, wakes and unsnoozes (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `snooze-${variant}-${Date.now()}@example.test`,
      "password12",
      "Snooze fixture",
    );
    await completeOnboarding(page);
    const botId = await createNamedBot(page, "Later");
    const otherId = await createNamedBot(page, "Today");
    const group = await rpc<Group>(page, "groups/create", {
      name: "Later team",
      botIds: [botId, otherId],
    });
    await page.reload();
    const sidebar = page.getByTestId("bots-sidebar");
    const showSidebar = async () => {
      await expect(page.getByPlaceholder("Message Today", { exact: true })).toBeVisible();
      if (
        variant === "narrow-dark" &&
        (await page.getByRole("button", { name: "Open navigation" }).isVisible())
      )
        await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(sidebar).toBeVisible();
    };
    await showSidebar();
    const row = sidebar
      .locator("[data-sidebar-group]")
      .getByRole("button", { name: /^Later(?:\s|$)/ })
      .filter({ hasText: "Later" })
      .first();
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Snooze", exact: true }).hover();
    await captureScreenshot(page, testInfo, `snooze-menu-${variant}`);
    await page.getByRole("menuitem", { name: "1 hour", exact: true }).click();
    const saved = async () =>
      (await rpc<Bot[]>(page, "bots/list", {})).find((bot) => bot.id === botId)!;
    await expect.poll(async () => (await saved()).snoozedUntil).toBeTruthy();
    await expect(
      sidebar.locator("[data-sidebar-group]").getByText("Later", { exact: true }),
    ).toHaveCount(0);
    await sidebar.getByRole("button", { name: /^Snoozed/ }).click();
    await expect(
      sidebar.getByRole("button", { name: "Unsnooze Later", exact: true }),
    ).toBeVisible();
    await captureScreenshot(page, testInfo, `snoozed-list-${variant}`);

    await sidebar.getByTestId("sidebar-search-trigger").click();
    const search = sidebar.getByTestId("sidebar-search").locator("input");
    await search.fill("Later");
    await expect(sidebar.getByRole("button", { name: /^Later Bot\b/ })).toBeVisible();
    await search.press("Escape");
    await sidebar.getByRole("button", { name: "Unsnooze Later", exact: true }).click();
    await expect.poll(async () => (await saved()).snoozedUntil).toBeNull();

    await rpc(page, "threads/snooze", {
      groupId: group.id,
      until: new Date(Date.now() + 3600000).toISOString(),
    });
    await rpc(page, "threads/snooze", { botId, until: new Date(Date.now() + 15000).toISOString() });
    await page.reload();
    await showSidebar();
    await sidebar.getByRole("button", { name: /^Snoozed/ }).click();
    await expect(
      sidebar.getByRole("button", { name: "Unsnooze Later team", exact: true }),
    ).toBeVisible();
    await sidebar.getByRole("button", { name: "Unsnooze Later team", exact: true }).click();
    await expect
      .poll(
        async () =>
          (await rpc<Group[]>(page, "groups/list", {})).find((item) => item.id === group.id)
            ?.snoozedUntil,
      )
      .toBeNull();
    await expect(
      sidebar.locator("[data-sidebar-group]").getByText("Later", { exact: true }),
    ).toBeVisible({ timeout: 25000 });
    await expect(sidebar.getByRole("button", { name: "Later Woke", exact: true })).toBeVisible();
    await captureScreenshot(page, testInfo, `snooze-awake-${variant}`);
    await sidebar
      .locator("[data-sidebar-group]")
      .getByRole("button", { name: /^Later(?:\s|$)/ })
      .first()
      .click();
    await expect(page.getByPlaceholder("Message Later", { exact: true })).toBeVisible();
    await expect.poll(async () => (await saved()).snoozedUntil).toBeNull();
  });
}
