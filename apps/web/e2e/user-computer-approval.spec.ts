import { expect, test } from "@playwright/test";

for (const mode of [
  { name: "desktop", width: 1440, height: 1000, theme: "light" },
  { name: "narrow-dark", width: 390, height: 844, theme: "dark" },
]) {
  test(`paired computer approval preserves scope ${mode.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: mode.width, height: mode.height });
    const errors: string[] = [],
      external: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (new URL(request.url()).hostname !== "127.0.0.1") external.push(request.url());
    });
    await page.goto(`/e2e/fixtures/user-computer-approval.html?theme=${mode.theme}`);
    const shell = page.getByTestId("approval-0"),
      app = page.getByTestId("approval-1");
    await expect(shell.getByText("Run on your computer?", { exact: true })).toBeVisible();
    await expect(shell.getByText("printf 'approved command'", { exact: false })).toBeVisible();
    await expect(
      app.getByText("Use com.apple.Safari on your computer?", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Allow in this space", exact: true }),
    ).toHaveCount(2);
    await expect(
      page.getByRole("button", { name: "Always allow this tool", exact: true }),
    ).toHaveCount(0);
    const pendingScreenshot = testInfo.outputPath(`computer-approval-${mode.name}.png`);
    await page.screenshot({ path: pendingScreenshot, fullPage: true });
    await testInfo.attach(`computer-approval-${mode.name}`, {
      path: pendingScreenshot,
      contentType: "image/png",
    });
    await shell.getByRole("button", { name: "Allow once", exact: true }).click();
    await expect(shell.getByText("Allowed once", { exact: true })).toBeVisible();
    await app.getByRole("button", { name: "Allow in this space", exact: true }).click();
    await expect(app.getByText("Allowed in this space", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
    expect(external).toEqual([]);
    const answeredScreenshot = testInfo.outputPath(`computer-approval-answered-${mode.name}.png`);
    await page.screenshot({ path: answeredScreenshot, fullPage: true });
    await testInfo.attach(`computer-approval-answered-${mode.name}`, {
      path: answeredScreenshot,
      contentType: "image/png",
    });
  });
}
