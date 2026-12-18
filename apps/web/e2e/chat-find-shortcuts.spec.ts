import { expect, test } from "@playwright/test";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

test("desktop Find searches the chat and command actions open keyboard help", async ({
  page,
}, testInfo) => {
  await signup(page, `chat-find-${Date.now()}@rakazo.test`, "password12", "Find Tester");
  await completeOnboarding(page);
  const botId = activeBotId(page);
  await rpc(page, "threads/clear", { botId });
  await rpc(page, "threads/send", { botId, text: "Release needle alpha. Release needle beta." });
  await rpc(page, "threads/stop", { botId });
  await page.addInitScript(() => {
    Object.defineProperty(window, "rakazoDesktop", {
      value: {
        platform: "linux",
        clipboard: {
          writeText: async (text: string) => {
            Reflect.set(window, "copiedDesktopText", text);
            return true;
          },
        },
        window: {
          close: async () => {},
          minimize: async () => {},
          toggleMaximize: async () => {},
          state: async () => ({ minimized: false, maximized: false, fullScreen: false }),
        },
        oauth: { onCallback: () => () => {} },
        menu: {
          onCommand: (listener: (command: string) => void) => {
            Reflect.set(window, "dispatchDesktopMenu", listener);
            return () => Reflect.deleteProperty(window, "dispatchDesktopMenu");
          },
        },
        update: {
          state: async () => ({
            phase: "idle",
            currentVersion: "0.1.0",
            availableVersion: null,
            percent: null,
            message: null,
            checkedAt: null,
          }),
        },
      },
    });
  });
  await page.reload();
  await expect(page.getByTestId("transcript")).toContainText("Release needle alpha.");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException("Document is not focused", "NotAllowedError");
        },
      },
    }),
  );
  const message = page
    .getByTestId("transcript")
    .locator("[data-message-id]")
    .filter({ hasText: "Release needle alpha. Release needle beta." })
    .first();
  await message.hover();
  await message.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "copiedDesktopText")))
    .toBe("Release needle alpha. Release needle beta.");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.evaluate(() => Reflect.get(window, "dispatchDesktopMenu")("find"));
  const bar = page.getByTestId("chat-find");
  const input = bar.getByRole("searchbox", { name: "Find in chat" });
  await expect(input).toBeFocused();
  await input.fill("needle");
  await expect(bar.getByText("1/2", { exact: true })).toBeVisible();
  await input.press("Enter");
  await expect(bar.getByText("2/2", { exact: true })).toBeVisible();
  await input.press("Shift+Enter");
  await expect(bar.getByText("1/2", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "desktop-chat-find");
  await page.keyboard.press("Escape");
  // User bubbles are literal text. Seed assistant markdown through the same thread
  // responses the open chat normally reads; a text fence would wrap as prose.
  await page.route(/\/rpc\/(bootstrap|threads\/get)$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const thread = body.json?.thread ?? body.json;
    if (thread?.threadId) {
      thread.messages.push({
        id: "msg-find-long-code",
        threadId: thread.threadId,
        seq: Number(thread.cursor ?? 0) + 1,
        role: "bot",
        botId: thread.botId,
        blocks: [
          {
            kind: "text",
            text: `\`\`\`ts\nhorizfindneedle\n${"long-code-".repeat(100)}horizfindneedle\n\`\`\``,
          },
        ],
        createdAt: new Date().toISOString(),
      });
    }
    await route.fulfill({ response, json: body });
  });
  await page.reload();
  const code = page
    .getByTestId("transcript")
    .locator("pre")
    .filter({ hasText: "horizfindneedle" })
    .first();
  await expect(code).toBeVisible();
  await expect
    .poll(() => code.evaluate((element) => element.scrollWidth > element.clientWidth))
    .toBe(true);
  await page.keyboard.press("ControlOrMeta+F");

  for (const direction of ["ltr", "rtl"]) {
    await code.evaluate((element, dir) => {
      element.setAttribute("dir", dir);
      element.scrollLeft = 0;
    }, direction);
    await input.fill("");
    await input.fill("horizfindneedle");
    await expect(bar.getByText("1/2")).toBeVisible();
    for (const button of ["Next match", "Previous match", "Next match"]) {
      await bar.getByRole("button", { name: button }).click();
      await expect(bar.getByText(button === "Previous match" ? "1/2" : "2/2")).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const range = CSS.highlights.get("rk-find-current")?.values().next().value;
            const pre = range?.startContainer.parentElement?.closest("pre");
            if (!(range instanceof Range) || !pre) return false;
            const match = range.getBoundingClientRect();
            const view = pre.getBoundingClientRect();
            const transcript = pre.closest('[data-testid="transcript"]');
            if (!transcript) return false;
            const outer = transcript.getBoundingClientRect();
            return (
              match.left >= view.left - 1 &&
              match.right <= view.right + 1 &&
              match.top >= outer.top - 1 &&
              match.bottom <= outer.bottom + 1
            );
          }),
        )
        .toBe(true);
    }
  }
  await captureScreenshot(page, testInfo, "desktop-chat-find-long-code");

  await input.press("Escape");
  await expect(bar).toHaveCount(0);
  await expect(page.locator('textarea[name="chat-message"]')).toBeFocused();
  await page.evaluate(() => Reflect.get(window, "dispatchDesktopMenu")("command-menu"));
  const palette = page.getByTestId("command-palette");
  await palette.getByTestId("command-palette-search").fill("Keyboard shortcuts");
  await palette.getByRole("option", { name: "Keyboard shortcuts", exact: true }).click();
  await expect(page.getByTestId("keyboard-shortcuts-dialog")).toBeVisible();
  await captureScreenshot(page, testInfo, "keyboard-shortcuts");
});
