import { MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";
import { asSystem, createDb, runAsTenant } from "@rakazo/db";
import { expect, it } from "vitest";
import { TRANSCRIBE, withSpeechCost } from "../voice/operator-cost.js";
import { dashboardActivityWindow, deploymentActivity, deploymentRunActivity } from "./activity.js";
import { deploymentAiUsage } from "./ai-usage.js";

it.skipIf(!process.env.VERIFY_DATABASE || !process.env.DATABASE_URL)(
  "reports new human accounts and their product usage over the same UTC window",
  async () => {
    const db = createDb(process.env.DATABASE_URL!);
    const prisma = asSystem(db.prisma);
    const prefix = `activity-${crypto.randomUUID()}`;
    const orgId = `${prefix}-org`;
    const web = `${prefix}-web`;
    const unknown = `${prefix}-unknown`;
    const old = `${prefix}-old`;
    const messaging = `${prefix}-messaging`;
    const now = new Date("2099-01-30T12:00:00.000Z");
    const onBoundary = new Date("2099-01-01T00:00:00.000Z");
    const beforeBoundary = new Date("2098-12-31T23:59:59.999Z");
    const today = new Date("2099-01-30T11:00:00.000Z");
    const account = (id: string, createdAt: Date) => ({
      id,
      name: "Example account",
      email: `${id}@example.test`,
      createdAt,
    });
    try {
      await prisma.user.createMany({
        data: [
          { ...account(web, onBoundary), signupSurface: "web", emailVerified: true },
          account(unknown, today),
          account(old, beforeBoundary),
          { ...account(messaging, today), email: `${messaging}${MESSAGING_EMAIL_SUFFIX}` },
        ],
      });
      await prisma.organization.create({
        data: { id: orgId, name: "Example", slug: orgId, createdAt: today },
      });
      const space = await prisma.space.create({
        data: { id: `${prefix}-space`, organizationId: orgId, name: "Example" },
      });
      const model = { spaceId: space.id, provider: "Example", model: "Example model" };
      await prisma.usageRecord.createMany({
        data: [
          { ...model, userId: web, createdAt: onBoundary, billing: "deployment", totalTokens: 150 },
          { ...model, userId: web, createdAt: today, billing: "api_key", totalTokens: 24 },
          { ...model, userId: unknown, createdAt: today, billing: "api_key" },
          {
            ...model,
            userId: web,
            createdAt: today,
            billing: "api_key",
            operationKind: "image",
            model: "Example image",
          },
          { ...model, userId: web, createdAt: today, billing: "credits", totalTokens: 60 },
          { ...model, userId: unknown, createdAt: today, model: "Other model" },
          { ...model, userId: web, createdAt: today, fundingSource: "operator" },
          { ...model, userId: web, createdAt: beforeBoundary },
          { ...model, userId: messaging, createdAt: today },
        ],
      });
      const owner = { spaceId: space.id, userId: web };
      await runAsTenant(owner, () =>
        withSpeechCost(
          db,
          owner,
          { deployment: false, cred: { provider: "Example" } },
          TRANSCRIBE,
          async () => ({
            usage: { unit: "seconds", units: 12, model: "Example speech" },
          }),
        ),
      );
      await prisma.voiceConnectionUsage.updateMany({
        where: owner,
        data: { createdAt: today },
      });
      await prisma.speechCost.create({
        data: {
          ...owner,
          id: `${prefix}-live`,
          provider: "Example",
          operation: "live",
          model: "Example live",
          unit: "seconds",
          accountedMicros: 1000n,
          reservedMicros: 1000n,
          microsPerUnit: 100,
          pricingSource: "fixture",
          pricingVersion: "test",
          createdAt: today,
        },
      });
      const bot = await prisma.bot.create({ data: { ...owner, name: "Example", color: "orange" } });
      const thread = await prisma.thread.create({ data: { ...owner, botId: bot.id } });
      const context = { ...owner, botId: bot.id, threadId: thread.id };
      const task = await prisma.task.create({
        data: { ...context, prompt: "Example", status: "done" },
      });
      await prisma.run.createMany({
        data: [
          { ...context, taskId: task.id, status: "done", trigger: "user", startedAt: onBoundary },
          { ...context, taskId: task.id, status: "done", trigger: "routine", startedAt: today },
          { ...context, taskId: task.id, status: "queued", trigger: "webhook" },
        ],
      });

      const result = await deploymentActivity(prisma, now);
      expect(result).toMatchObject({
        signups: 2,
        verifiedSignups: 1,
        signupPlatforms: [
          { platform: null, signups: 1 },
          { platform: "web", signups: 1 },
        ],
        modelUsers: 2,
        modelCalls: 6,
        usage: {
          modelSources: expect.arrayContaining([
            { source: "taskilo", calls: 1, accounts: 1, measuredCalls: 1, reportedTokens: 150 },
            { source: "customer", calls: 3, accounts: 2, measuredCalls: 1, reportedTokens: 24 },
            { source: "credits", calls: 1, accounts: 1, measuredCalls: 1, reportedTokens: 60 },
            { source: "operations", calls: 1, accounts: 1, measuredCalls: 0, reportedTokens: 0 },
            { source: "unattributed", calls: 1, accounts: 1, measuredCalls: 0, reportedTokens: 0 },
          ]),
          models: expect.arrayContaining([
            expect.objectContaining({ source: "taskilo", model: "Example model", calls: 1 }),
            expect.objectContaining({ source: "customer", model: "Example model", calls: 2 }),
            expect.objectContaining({
              source: "customer",
              model: "Example image",
              calls: 1,
              measuredCalls: 0,
            }),
          ]),
          voiceSources: [
            { source: "customer", calls: 1, accounts: 1 },
            { source: "taskilo", calls: 1, accounts: 1 },
          ],
          voice: [
            {
              source: "customer",
              provider: "Example",
              operation: "transcribe",
              model: "Example speech",
              unit: "seconds",
              calls: 1,
              accounts: 1,
              measuredCalls: 1,
              reportedUnits: 12,
            },
            {
              source: "taskilo",
              provider: "Example",
              operation: "live",
              model: "Example live",
              unit: "seconds",
              calls: 1,
              accounts: 1,
              measuredCalls: 0,
              reportedUnits: 0,
            },
          ],
        },
        runs: { user: 1, messaging: 0, routine: 1, webhook: 0 },
      });
      await expect(
        deploymentAiUsage(prisma, dashboardActivityWindow(now), unknown),
      ).resolves.toMatchObject({
        modelUsers: 1,
        modelCalls: 2,
        usage: { voiceSources: [], voice: [] },
      });
      expect(result.dailySignups).toHaveLength(30);
      expect(result.dailySignups[0]).toEqual({ date: "2099-01-01", signups: 1 });
      expect(result.dailySignups[1]).toEqual({ date: "2099-01-02", signups: 0 });
      expect(result.dailySignups.at(-1)).toEqual({ date: "2099-01-30", signups: 1 });
      await expect(
        deploymentRunActivity(prisma, dashboardActivityWindow(now), unknown),
      ).resolves.toEqual({
        user: 0,
        messaging: 0,
        routine: 0,
        webhook: 0,
      });
    } finally {
      try {
        await prisma.speechCost.deleteMany({ where: { id: `${prefix}-live` } });
        await prisma.organization.deleteMany({ where: { id: orgId } });
        await prisma.user.deleteMany({ where: { id: { in: [web, unknown, old, messaging] } } });
      } finally {
        await db.prisma.$disconnect();
        await db.pool.end();
      }
    }
  },
);
