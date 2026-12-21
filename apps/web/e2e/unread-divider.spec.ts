import { expect, test } from "@playwright/test";
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  createNamedBot,
  rpc,
  signup,
} from "./helpers/helpers";

for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`message unread boundaries persist across visits (${variant})`, async ({
    page,
  }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(page, `read-${variant}-${Date.now()}@example.test`, "password12", "Read fixture");
    await completeOnboarding(page);
    const botId = activeBotId(page);
    // A divider needs a read message before the first unread reply.
    await page.getByPlaceholder("Message Steve").fill("hello");
    await page.keyboard.press("Enter");
    const reply = async () => {
      const { messages, run } = await rpc<ThreadSnapshot>(page, "threads/get", { botId });
      return !run && messages.length > 1 && messages.at(-1)?.role === "bot"
        ? messages.at(-1)
        : null;
    };
    await expect.poll(reply).toBeTruthy();
    const candidate = await reply();
    const otherId = await createNamedBot(page, "Elsewhere");
    await rpc(page, "threads/markRead", { botId });
    await rpc(page, "threads/markUnread", { botId, messageId: candidate!.id });
    await page.goto(`/app/${botId}`);
    const divider = page.getByTestId("unread-divider");
    await expect(divider).toBeVisible();
    await expect(divider.getByText("New messages", { exact: true })).toHaveCount(1);
    const message = page.locator(`[data-message-id="${candidate!.id}"]`);
    await expect(message).toBeVisible();
    expect(
      await message.evaluate((node) => {
        const divider = document.querySelector('[data-testid="unread-divider"]')!;
        return Boolean(divider.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);
      }),
    ).toBe(true);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(divider).toBeVisible();
    await captureScreenshot(page, testInfo, `unread-${variant}`);

    // Marking the stored message unread holds the dot for the rest of this visit.
    await message.hover();
    await message.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click();
    const isUnread = async () =>
      (await rpc<Bot[]>(page, "bots/list", {})).find((bot) => bot.id === botId)?.unread;
    await expect.poll(isUnread).toBe(true);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await isUnread()).toBe(true);

    await page.goto(`/app/${otherId}`);
    await expect(page.getByPlaceholder("Message Elsewhere")).toBeVisible();
    await page.goto(`/app/${botId}`);
    await expect(divider).toBeVisible();
    await expect.poll(isUnread).toBe(false);
    await page.goto(`/app/${otherId}`);
    await expect(page.getByPlaceholder("Message Elsewhere")).toBeVisible();
    await page.goto(`/app/${botId}`);
    await expect(message).toBeVisible();
    await expect(divider).toHaveCount(0);
  });
}
