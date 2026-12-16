import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, openUserSettings, signup } from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`account export confirms identity and imports into new Spaces (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(
      page,
      `account-data-${variant}-${Date.now()}@example.test`,
      "password12",
      "Archive fixture",
    );
    await completeOnboarding(page);
    const selected = await page.evaluate(() => localStorage.getItem("rakazo:space-id"));
    if (
      variant === "narrow-dark" &&
      (await page.getByRole("button", { name: "Open navigation" }).isVisible())
    )
      await page.getByRole("button", { name: "Open navigation" }).click();
    const settings = await openUserSettings(page);
    const data = settings.getByRole("region", { name: "Your data", exact: true });
    await expect(data.getByRole("button", { name: "Export data" })).toBeVisible();
    await data.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(data.getByRole("button", { name: "Import data" })).toBeInViewport({ ratio: 1 });
    await captureScreenshot(page, testInfo, `account-data-${variant}`);
    const downloading = page.waitForEvent("download");
    await data.getByRole("button", { name: "Export data" }).click();
    const confirmation = page.getByRole("dialog", { name: "Confirm it's you", exact: true });
    await expect(confirmation).toBeVisible();
    await captureScreenshot(page, testInfo, `account-export-confirmation-${variant}`);
    await confirmation.getByLabel("Current password", { exact: true }).fill("password12");
    await confirmation.getByRole("button", { name: "Continue", exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^taskilo-export-.*\.zip$/);
    expect(await download.failure()).toBeNull();
    const path = await download.path();
    expect(path).toBeTruthy();
    const archive = await readFile(path!);
    expect(archive.subarray(0, 2).toString()).toBe("PK");
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/account/import") uploads.push(request.method());
    });
    const uploaded = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/account/import",
    );
    await data
      .getByTestId("account-import-file")
      .setInputFiles({ name: "account.zip", mimeType: "application/zip", buffer: archive });
    const response = await uploaded;
    expect(
      response.status(),
      response.ok() ? "" : await response.text().catch(() => "Response unavailable"),
    ).toBe(200);
    await expect(data.getByText("Done", { exact: true })).toBeVisible();
    expect(uploads).toEqual(["POST"]);
    expect(await page.evaluate(() => localStorage.getItem("rakazo:space-id"))).toBe(selected);
    await data.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await expect(data.getByRole("button", { name: "Import data" })).toBeInViewport({ ratio: 1 });
    await captureScreenshot(page, testInfo, `account-imported-${variant}`);
    await settings.getByRole("button", { name: "Close user settings", exact: true }).click();
    if (
      variant === "narrow-dark" &&
      (await page.getByRole("button", { name: "Open navigation" }).isVisible())
    )
      await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(
      page
        .getByTestId("bots-sidebar")
        .getByRole("button", { name: "Actions for Personal", exact: true }),
    ).toHaveCount(2);
  });
}
