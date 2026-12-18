import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test.skip(!process.env.TASKILO_FLEET_TEST, "Requires disposable offline fleet runtime fixture");
for (const variant of ["desktop", "narrow-dark"] as const) {
  for (const answer of ["allow", "deny"] as const) {
    test(`reviews fleet instruction changes: ${answer} (${variant})`, async ({
      page,
    }, testInfo) => {
      if (variant === "narrow-dark") {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: "dark" });
      }
      await signup(page, `fleet-${randomUUID()}@example.test`, "password12", "Fleet fixture");
      await completeOnboarding(page);
      const botId = activeBotId(page);
      await rpc(page, "threads/stop", { botId });
      const child = await rpc<{ id: string }>(page, "bots/create", {
        name: "Fleet target",
        title: "",
        description: "",
        instructions: "Original instructions",
        notifyOnFinish: false,
      });
      await rpc(page, "threads/stop", { botId: child.id });
      await rpc(page, "threads/send", { botId, text: `Fleet fixture target ${child.id}` });
      await page.reload();
      const card = page.locator("[data-message-id]").filter({
        has: page.getByText("Replace the instructions of Fleet target?", { exact: true }),
      });
      await expect(card).toBeVisible();
      await expect(card.getByText("Approved fleet instructions", { exact: false })).toBeVisible();
      await expect(
        card.getByRole("button", { name: "Always allow this tool", exact: true }),
      ).toHaveCount(0);
      await captureScreenshot(page, testInfo, `fleet-${variant}-${answer}-pending`);
      await card
        .getByRole("button", { name: answer === "allow" ? "Allow once" : "Deny", exact: true })
        .click();
      await expect(card.getByRole("button", { name: "Allow once", exact: true })).toHaveCount(0);
      await expect
        .poll(async () => {
          const bots = await rpc<Array<{ id: string; instructions: string }>>(
            page,
            "bots/list",
            {},
          );
          return bots.find((bot) => bot.id === child.id)?.instructions;
        })
        .toBe(answer === "allow" ? "Approved fleet instructions" : "Original instructions");
      await expect(
        page.getByTestId("message-bot-bubble").getByText("Fleet fixture complete", { exact: true }),
      ).toBeVisible();
      await captureScreenshot(page, testInfo, `fleet-${variant}-${answer}-resolved`);
    });
  }
}
