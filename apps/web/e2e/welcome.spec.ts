import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers/helpers";

for (const theme of ["light", "dark"] as const) {
  test(`welcome offers clear account entry in ${theme} mode`, async ({ page }, testInfo) => {
    await page.addInitScript((preference) => {
      localStorage.setItem("rakazo.uiAppearance", preference);
    }, theme);
    await page.route("**/api/auth/get-session*", (route) => route.fulfill({ json: null }));
    await page.route("**/api/auth/capabilities", (route) =>
      route.fulfill({
        json: { passwordAuth: true, sso: null, passwordReset: false, resetUrl: null },
      }),
    );
    await page.goto("/welcome");
    await expect(page.getByRole("heading", { name: "Taskilo", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Create an account" })).toHaveAttribute(
      "href",
      "/sign-up",
    );
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
    await captureScreenshot(page, testInfo, `welcome-${theme}`);
  });
}
