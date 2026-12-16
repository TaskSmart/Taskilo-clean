import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { createDb, createRepos, runAsSystem } from "@rakazo/db";
import { captureScreenshot, completeOnboarding, rpc, signupThroughForm } from "../helpers/helpers";

function rosterRow(page: Page, name: RegExp) {
  return page.locator("[data-sidebar-group] [data-roster-bot-id]").filter({
    has: page.locator("[data-roster-bot-name]").filter({ hasText: name }),
  });
}

test("created bots appear as regular bots and reorder across their creator", async ({
  page,
}, testInfo) => {
  const stamp = Date.now();
  await signupThroughForm(page, `created-bots-${stamp}@rakazo.test`, "password12", "Test User");
  await completeOnboarding(page);

  const composer = page.locator('textarea[name="chat-message"]');
  await composer.fill("spawn a bot named Scout to research venues");
  await page.keyboard.press("Enter");

  const scout = rosterRow(page, /Scout/);
  const chief = rosterRow(page, /^Chief/);
  const approve = page.getByRole("button", { name: "Allow once", exact: true });
  await expect(scout.or(approve).first()).toBeVisible({ timeout: 30_000 });
  if (await approve.isVisible()) await approve.click();
  await expect(scout).toBeVisible({ timeout: 30_000 });
  await expect(chief).toBeVisible();
  const sidebar = page.locator("aside").first();
  await expect(sidebar.getByRole("button", { name: /^(Collapse|Expand) Chief$/ })).toHaveCount(0);
  // Both rows use the same inset; creation provenance must not indent a bot.
  const inset = (row: ReturnType<typeof rosterRow>) =>
    row.evaluate((element) => getComputedStyle(element).paddingInlineStart);
  expect(await inset(scout)).toEqual(await inset(chief));
  await page.mouse.move(1, 1);
  await captureScreenshot(page, testInfo, "sidebar-created-bots");

  await page.reload();
  await expect(scout).toBeVisible();
  await expect(chief).toBeVisible();

  const rosterOrder = () => sidebar.locator("[data-roster-bot-name]").allTextContents();
  const before = await rosterOrder();
  expect(before).toHaveLength(2);
  const last = before[1] === "Scout" ? scout : chief;
  await last.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(rosterOrder).toEqual([before[1], before[0]]);

  await scout.click();
  await expect(page).toHaveURL(/\/app\/[^/]+$/);
  await expect(page.getByPlaceholder("Message Scout")).toBeVisible();
});

test("a bot created without a starting task introduces itself on the first open", async ({
  page,
}, testInfo) => {
  const email = `bot-welcome-${Date.now()}@rakazo.test`;
  await signupThroughForm(page, email, "password12", "Test User");
  await completeOnboarding(page);

  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", {});
  const { prisma, pool } = createDb(process.env.DATABASE_URL!);
  const description = "Helps research venues and compare options.";
  try {
    const scout = await runAsSystem("seed a bot spawned without a task", async () => {
      const chief = await prisma.bot.findFirstOrThrow({ where: { spaceId, name: "Chief" } });
      const thread = await prisma.thread.findUniqueOrThrow({ where: { botId: chief.id } });
      const source = { spaceId, userId: chief.userId, botId: chief.id, threadId: thread.id };
      const task = await prisma.task.create({
        data: { ...source, prompt: "Create a venue research bot", status: "completed" },
      });
      const run = await prisma.run.create({
        data: { ...source, taskId: task.id, trigger: "user", status: "completed" },
      });
      return createRepos(prisma).createBot(
        { userId: chief.userId, spaceId, email, isDeploymentOwner: false },
        {
          name: "Scout",
          description,
          instructions: "Help compare venues.",
          notifyOnFinish: true,
          parentBotId: chief.id,
          spawnKey: `welcome-${chief.id}`,
          initialMessage: {
            role: "system",
            blocks: [{ kind: "meta", text: "Created by Chief" }],
            runId: run.id,
          },
        },
      );
    });
    await page.goto(`/app/${scout.id}`);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }

  const welcome = page.getByText("Hi, I’m Scout.", { exact: true });
  await expect(welcome).toBeVisible();
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await page.mouse.move(1, 1);
  await captureScreenshot(page, testInfo, "spawned-bot-welcome");
  await page.reload();
  await expect(welcome).toHaveCount(1);
});
