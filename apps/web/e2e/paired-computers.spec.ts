import { expect, test } from "@playwright/test";
import { captureScreenshot } from "./helpers/helpers";

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000, theme: "light" },
  { name: "narrow-dark", width: 390, height: 844, theme: "dark" },
]) {
  test(`account computer consent and removal (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [],
      external: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith("http://127.0.0.1:"))
        external.push(request.url());
    });
    await page.route("**/api/auth/get-session*", (route) =>
      route.fulfill({
        json: {
          user: {
            id: "fixture_user",
            email: "fixture@example.test",
            name: "Fixture",
            emailVerified: true,
            createdAt: "2026-01-01",
            updatedAt: "2026-01-01",
          },
          session: {
            id: "fixture_session",
            userId: "fixture_user",
            token: "synthetic",
            expiresAt: "2099-01-01T00:00:00Z",
            createdAt: "2026-01-01",
            updatedAt: "2026-01-01",
          },
        },
      }),
    );
    let removed = false,
      failRefresh = false,
      deletes = 0;
    await page.route("**/api/devices**", (route) => {
      const request = route.request(),
        headers = request.headers();
      expect(headers["x-taskilo-device-account"]).toBe("fixture_user");
      expect(headers["x-taskilo-device-session"]).toBe("fixture_session");
      expect(headers["x-rakazo-space-id"]).toBeUndefined();
      if (request.method() === "DELETE") {
        expect(new URL(request.url()).pathname).toBe("/api/devices/device_1");
        removed = true;
        failRefresh = true;
        deletes++;
        return route.fulfill({ status: 204 });
      }
      if (failRefresh) return route.fulfill({ status: 503 });
      return route.fulfill({
        json: {
          devices: removed ? [] : [{ deviceId: "device_1", name: "Studio Mac", connected: true }],
        },
      });
    });
    await page.goto(`/e2e/fixtures/paired-computers.html?desktop=1&theme=${viewport.theme}`);
    await expect(page.getByText("Studio Mac", { exact: true })).toBeVisible();
    const toggle = page.getByRole("switch", { name: "Use this Mac" });
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("Remove computer?", { exact: true })).toBeVisible();
    expect(deletes).toBe(0);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByText("Remove computer?", { exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("button", { name: "Remove", exact: true }).last().click();
    await expect(page.getByRole("alert")).toHaveText("Could not load computers");
    await expect(page.getByRole("button", { name: "Remove", exact: true })).toBeDisabled();
    expect(deletes).toBe(1);
    await captureScreenshot(page, testInfo, `paired-computers-${viewport.name}`);
    failRefresh = false;
    await page.getByRole("button", { name: "Reload", exact: true }).click();
    await expect(page.getByText("No paired computers", { exact: true })).toBeVisible();
    await expect(toggle).not.toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
  });
}
