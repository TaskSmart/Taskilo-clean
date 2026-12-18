import { expect, test } from "@playwright/test";
import {
  activeBotId,
  captureScreenshot,
  completeOnboarding,
  rpc,
  signup,
} from "../helpers/helpers";

test("invites users to the configured Taskilo channel", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await signup(page, `channel-prompt-${Date.now()}@rakazo.test`, "password12", "Sample");
  await completeOnboarding(page);
  await rpc(page, "onboarding/dismissFocus", { botId: activeBotId(page) });
  await page.evaluate(() => localStorage.setItem("rakazo.githubStarPrompt.sent", "5"));

  const composer = page.getByRole("combobox", { name: /Message/ });
  await composer.fill("What should I work on today?");
  await composer.press("Enter");

  const prompt = page.getByRole("complementary", { name: "Enjoying Taskilo?" });
  const channelUrl = process.env.VITE_TASKILO_YOUTUBE_CHANNEL_URL;
  if (!channelUrl) {
    await expect(
      page.getByTestId("transcript").getByText("What should I work on today?", { exact: true }),
    ).toBeVisible();
    await expect(prompt).toBeHidden();
    await expect(page.getByRole("link", { name: "Star on GitHub" })).toHaveCount(0);
    return;
  }

  await expect(prompt).toBeVisible();
  await expect(prompt.getByRole("link", { name: "Visit YouTube channel" })).toHaveAttribute(
    "href",
    channelUrl,
  );
  await captureScreenshot(page, testInfo, "taskilo-channel-prompt");

  await prompt.getByRole("button", { name: "Not now" }).click();
  await expect(prompt).toBeHidden();
  await page.reload();
  await composer.fill("And tomorrow?");
  await composer.press("Enter");
  await expect(
    page.getByTestId("transcript").getByText("And tomorrow?", { exact: true }),
  ).toBeVisible();
  await expect(prompt).toBeHidden();
});
