import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import {
  asSystem,
  createDb,
  createThreadMessage,
  LocalKeyProvider,
  masterKeysFromEnv,
  runAsTenant,
} from "@rakazo/db";
import { activeBotId, captureScreenshot, completeOnboarding, rpc, signup } from "./helpers/helpers";

const url = process.env.TASKILO_HELPER_TEST_DATABASE_URL;
if (url && !new URL(url).pathname.startsWith("/taskilo_background_helpers_"))
  throw new Error("Helper acceptance requires a disposable helper database");
test.skip(!url, "Requires disposable helper setup");
for (const variant of ["desktop", "narrow-dark"] as const) {
  test(`stops a background helper from its card (${variant})`, async ({ page }, testInfo) => {
    if (variant === "narrow-dark") {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: "dark" });
    }
    await signup(page, `helper-${randomUUID()}@example.test`, "password12", "Helper fixture");
    await completeOnboarding(page);
    const botId = activeBotId(page);
    await rpc(page, "threads/stop", { botId });
    const me = await rpc<{ userId: string; spaceId: string }>(page, "me", {});
    const db = createDb(url!, {
      keyProvider: new LocalKeyProvider(
        masterKeysFromEnv({ ENCRYPTION_KEY: process.env.TASKILO_HELPER_TEST_ENCRYPTION_KEY }),
      ),
    });
    const fixture = asSystem(db.prisma, "background helper browser fixture");
    try {
      const thread = await fixture.thread.findUniqueOrThrow({ where: { botId } });
      const run = await fixture.run.create({
        data: {
          spaceId: me.spaceId,
          userId: me.userId,
          botId,
          threadId: thread.id,
          taskId: (
            await fixture.task.create({
              data: {
                spaceId: me.spaceId,
                userId: me.userId,
                botId,
                threadId: thread.id,
                prompt: "Research",
                status: "running",
              },
            })
          ).id,
          trigger: "user",
          status: "running",
          leaseOwner: "browser-fixture",
          leaseFence: 1,
          leaseExpiresAt: new Date(Date.now() + 120_000),
        },
      });
      // Seed an already-running card and a sleeping helper so the browser owns the stop action.
      const helper = await runAsTenant(me, async () => {
        const message = await createThreadMessage(db.prisma, {
          threadId: thread.id,
          botId,
          role: "bot",
          blocks: [
            {
              kind: "subagent",
              agentId: "browser-helper",
              name: "Research scout",
              task: "Compare the available options",
              status: "running",
            },
          ],
        });
        const child = await db.prisma.thread.create({
          data: { userId: me.userId, spaceId: me.spaceId, helperBotId: botId },
        });
        const scope = { spaceId: me.spaceId, userId: me.userId, botId, threadId: child.id };
        const task = await db.prisma.task.create({
          data: { ...scope, prompt: "Compare the available options", status: "queued" },
        });
        return db.prisma.run.create({
          data: {
            ...scope,
            taskId: task.id,
            trigger: BACKGROUND_HELPER_TRIGGER,
            delegatedFromRunId: run.id,
            sourceMessageId: message.id,
            clientNonce: "background-helper:browser-helper",
            status: "queued",
            wakeAt: new Date(Date.now() + 3_600_000),
          },
        });
      });
      await page.reload();
      const card = page.locator(`[data-message-id="${helper.sourceMessageId}"]`);
      await expect(card.getByText("Research scout", { exact: true })).toBeVisible();
      await expect(card.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
      await captureScreenshot(page, testInfo, `helper-${variant}-running`);
      await card.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(card.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
      await expect(card.getByText("Stopped.", { exact: true })).toBeVisible();
      expect(await fixture.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
        status: "running",
      });
      expect(
        await fixture.run.count({ where: { clientNonce: `helper-result:${helper.id}` } }),
      ).toBe(0);
      await captureScreenshot(page, testInfo, `helper-${variant}-stopped`);
      await rpc(page, "threads/stop", { botId });
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });
}
