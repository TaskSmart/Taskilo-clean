import { randomUUID } from "node:crypto";
import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { aiRecipient } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { createDb } from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createSpeechSummarizer } from "./calls/speech-summary.js";

const databaseUrl = process.env.TASKILO_AGENT_IMPORT_TEST_DATABASE_URL;
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.startsWith("/taskilo_agent_import_")
  )
    throw new Error("Requires a disposable local taskilo_agent_import_* database");
}
(databaseUrl ? describe : describe.skip)("spoken summary consent and usage (PostgreSQL)", () => {
  const suffix = randomUUID();
  const userId = `summary-user-${suffix}`,
    otherId = `summary-other-${suffix}`;
  const organizationId = `summary-org-${suffix}`,
    spaceId = `summary-space-${suffix}`,
    secondSpaceId = `summary-second-${suffix}`;
  const botId = `summary-bot-${suffix}`;
  const actor: Actor = { userId, spaceId, email: "summary@example.test", isDeploymentOwner: false };
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  const model: AgentRunRequest["model"] = {
    provider: "openai-compatible",
    id: "summary-model",
    baseUrl: "https://summary.example.test/v1",
  };
  const recipientKey = aiRecipient({ ...model, use: "model" })!.key;
  const run = vi.fn<AgentRuntime["run"]>();
  const runtime: AgentRuntime = {
    describe: () => ({
      id: "summary-fixture",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: {
        compaction: true,
        streaming: true,
        tools: false,
        scripted: false,
      },
    }),
    run,
    abort: vi.fn(),
  };
  const resolveModel = vi.fn().mockResolvedValue(model);
  const summarize = () => createSpeechSummarizer({ prisma, runtime, resolveModel });
  const allow = (
    scope = { userId, spaceId },
    key = recipientKey,
    version = AI_DISCLOSURE_VERSION,
  ) => prisma.aiDataConsent.create({ data: { ...scope, recipientKey: key, version } });

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.user.createMany({
      data: [userId, otherId].map((id) => ({
        id,
        name: "Summary fixture",
        email: `${id}@example.test`,
      })),
    });
    await prisma.organization.create({
      data: {
        id: organizationId,
        name: "Summary fixture",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await prisma.member.createMany({
      data: [userId, otherId].map((id) => ({
        id: `${id}-member`,
        organizationId,
        userId: id,
        role: "member",
        createdAt: new Date(),
      })),
    });
    for (const id of [spaceId, secondSpaceId]) {
      await prisma.space.create({
        data: { id, organizationId, name: "Summary fixture", createdByUserId: userId },
      });
      await prisma.spaceMember.createMany({
        data: [userId, otherId].map((memberId) => ({
          id: `${id}-${memberId}`,
          spaceId: id,
          organizationId,
          userId: memberId,
          createdAt: new Date(),
        })),
      });
    }
    await prisma.bot.create({
      data: { id: botId, spaceId, userId, name: "Summary fixture", color: "gray" },
    });
  });
  beforeEach(async () => {
    await prisma.aiDataConsent.deleteMany({ where: { userId: { in: [userId, otherId] } } });
    await prisma.usageRecord.deleteMany({ where: { spaceId } });
    resolveModel.mockResolvedValue(model);
    run.mockClear();
    run.mockImplementation(async function* () {
      yield { type: "done", text: "Completed. Review the result." };
    });
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    await close();
  });

  it("requires exact account, Space, endpoint and disclosure version", async () => {
    await allow({ userId: otherId, spaceId });
    await allow({ userId, spaceId: secondSpaceId });
    const wrongKey = aiRecipient({
      ...model,
      baseUrl: "https://different.example.test/v1",
      use: "model",
    })!.key;
    await allow({ userId, spaceId }, wrongKey);
    const summarizeReply = summarize();
    expect(await summarizeReply(actor, botId, "Private reply")).toBeNull();
    await allow({ userId, spaceId }, recipientKey, "old-version");
    expect(await summarizeReply(actor, botId, "Private reply")).toBeNull();
    expect(run).not.toHaveBeenCalled();
    await prisma.aiDataConsent.update({
      where: { userId_spaceId_recipientKey: { userId, spaceId, recipientKey } },
      data: { version: AI_DISCLOSURE_VERSION },
    });
    expect(await summarizeReply(actor, botId, "Private reply")).toBe(
      "Completed. Review the result.",
    );
  });

  it("refuses cached summaries after consent revocation or membership removal", async () => {
    await allow();
    const summarizeReply = summarize();
    await summarizeReply(actor, botId, "Private reply");
    await prisma.aiDataConsent.deleteMany({ where: { userId, spaceId } });
    expect(await summarizeReply(actor, botId, "Private reply")).toBeNull();
    await allow();
    await prisma.spaceMember.delete({ where: { spaceId_userId: { spaceId, userId } } });
    expect(await summarizeReply(actor, botId, "Private reply")).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    await prisma.spaceMember.create({
      data: { id: `${spaceId}-${userId}`, spaceId, organizationId, userId, createdAt: new Date() },
    });
  });

  it("persists attributed usage exactly once for duplicate delivery", async () => {
    await allow();
    const callId = `summary-call-${suffix}`;
    run.mockImplementation(async function* (request) {
      const event = {
        type: "usage" as const,
        provider: model.provider,
        model: model.id,
        callId,
        inputTokens: 51,
        outputTokens: 9,
      };
      await request.onUsage!(event);
      yield { ...event, accounted: true };
      yield event;
      yield { type: "done", text: "Completed." };
    });
    expect(await summarize()(actor, botId, "Private reply")).toBe("Completed.");
    const rows = await prisma.usageRecord.findMany({ where: { spaceId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId,
      spaceId,
      botId,
      callId,
      inputTokens: 51,
      outputTokens: 9,
      operationKind: "setup",
      runId: null,
    });
    expect(rows[0]!.operationId).toMatch(/^speech-summary:/);
  });
});
