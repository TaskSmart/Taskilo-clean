import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { UI_LOCALES } from "@rakazo/i18n";
import { captureScreenshot, completeOnboarding, openUserSettings, signup } from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`shared language catalogs load, scroll and persist Hebrew direction (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `shared-locales-${randomUUID()}@example.test`,
      "password12",
      "Locale fixture",
    );
    await completeOnboarding(page);
    if (variant === "narrow-dark")
      await page.getByRole("button", { name: "Open navigation", exact: true }).click();
    const settings = await openUserSettings(page);
    const picker = settings.getByTestId("ui-locale-select");
    for (const [locale, name, language] of [
      ["ja", "日本語", "言語"],
      ["nl", "Nederlands", "Taal"],
      ["pl", "Polski", "Język"],
      ["zh-TW", "繁體中文", "語言"],
      ["he", "עברית", "שפה"],
    ] as const) {
      await picker.click();
      const options = settings.getByRole("listbox");
      await expect(options.getByRole("option")).toHaveCount(UI_LOCALES.length);
      expect(await options.evaluate((element) => element.clientHeight <= 256)).toBe(true);
      await options.getByRole("option", { name, exact: true }).click();
      await expect(picker).toHaveText(name);
      await expect(settings.getByRole("combobox", { name: language, exact: true })).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
    }
    expect(await settings.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await captureScreenshot(page, testInfo, `shared-language-hebrew-${variant}`);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });
}
