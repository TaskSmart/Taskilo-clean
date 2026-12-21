import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Routine } from "@rakazo/contracts";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test.skip(!process.env.TASKILO_WATCH_TEST, "Requires a disposable offline watch API fixture");
for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`creates and edits an HTTPS watch (${variant})`, async ({ page }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(page, `watch-${randomUUID()}@example.test`, "password12", "Watch fixture");
    await completeOnboarding(page);
    const botId = activeBotId(page);
    await rpc(page, "threads/stop", { botId });
    await page.getByTitle("Agent computer").click();
    await page.getByRole("button", { name: "Create Routine" }).click();
    await page.getByRole("switch", { name: "Active", exact: true }).click();
    await page.getByLabel("Name", { exact: true }).fill("Endpoint changes");
    await page.getByLabel("Instruction", { exact: true }).fill("Summarize the change");
    await page.getByRole("button", { name: "Add trigger" }).click();
    await page.getByRole("menuitem", { name: "When something changes", exact: true }).click();
    await page.getByLabel("What to watch", { exact: true }).selectOption("http");
    await page.getByLabel("HTTPS URL", { exact: true }).fill("https://example.com/status");
    await page.getByLabel(/Check every/).fill("10");
    await page.getByRole("button", { name: "Add trigger" }).click();
    await expect(page.getByRole("menuitem", { name: "On a schedule", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    const created = page.waitForResponse(
      (response) => response.url().includes("/rpc/routines/create") && response.ok(),
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await created;
    const rows = await rpc<Routine[]>(page, "routines/list", { botId });
    const routine = rows.find((row) => row.name === "Endpoint changes")!;
    expect(routine).toMatchObject({
      active: false,
      crons: [],
      watch: { kind: "http", everyMinutes: 10 },
      watchState: null,
      nextRunAt: null,
    });
    await expect(page.getByLabel("HTTPS URL", { exact: true })).toHaveValue(
      "https://example.com/status",
    );
    await captureScreenshot(page, testInfo, `watch-${variant}-saved`);
    await page.getByLabel(/Check every/).fill("20");
    const updated = page.waitForResponse(
      (response) => response.url().includes("/rpc/routines/update") && response.ok(),
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await updated;
    const saved = (await rpc<Routine[]>(page, "routines/list", { botId })).find(
      (row) => row.id === routine.id,
    );
    expect(saved?.watch?.everyMinutes).toBe(20);
    await page.getByRole("button", { name: "Remove change trigger", exact: true }).click();
    await page.getByRole("button", { name: "Add trigger" }).click();
    await expect(page.getByRole("menuitem", { name: "On a schedule", exact: true })).toBeEnabled();
  });
}
