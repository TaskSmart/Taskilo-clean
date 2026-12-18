import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobPublisher } from "@rakazo/adapter-kit";
import { reconcileStrategicInitiatives } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import {
  asSystem,
  bootstrapUserSpace,
  createRepos,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TASKILO_DAILY_CHECK_INS_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_daily_check_ins_"))
)
  throw new Error("Requires a disposable local taskilo_daily_check_ins_ database");
const postgres = url ? describe : describe.skip;
postgres("daily check-ins with restricted PostgreSQL and the actual executor", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  let p: Awaited<ReturnType<typeof createApp>>["prisma"];
  const dataDir = mkdtempSync(join(tmpdir(), "taskilo-daily-check-ins-"));
  const users: string[] = [];
  const organizations: string[] = [];
  const botIds: string[] = [];
  const now = new Date();
  const enqueue = vi.fn(async () => undefined);
  const jobs = { enqueue } as unknown as JobPublisher;
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: url!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
    });
    p = asSystem(handles.prisma, "daily check-in synthetic fixtures");
    expect(await describeRowSecurity(handles.prisma)).toMatchObject({ enforced: true });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    enqueue.mockReset();
    await p.bot.updateMany({ where: { id: { in: botIds } }, data: { dailyCheckIns: false } });
  });
  afterAll(async () => {
    try {
      if (p) {
        await p.organization.deleteMany({ where: { id: { in: organizations } } });
        await p.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      await handles?.stop();
      vi.unstubAllEnvs();
      rmSync(dataDir, { recursive: true, force: true });
    }
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  async function seed() {
    const userId = randomUUID();
    users.push(userId);
    const email = `${userId}@example.test`;
    await p.user.create({ data: { id: userId, name: "Fixture", email, emailVerified: false } });
    const { spaceId } = await bootstrapUserSpace(p, { id: userId });
    const space = await p.space.findUniqueOrThrow({ where: { id: spaceId } });
    organizations.push(space.organizationId);
    const actor = { spaceId, userId, email, isDeploymentOwner: false };
    const bot = await runAsTenant(actor, () =>
      createRepos(handles.prisma).createBot(actor, {
        name: "Fixture",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      }),
    );
    expect(bot.dailyCheckIns).toBe(false);
    botIds.push(bot.id);
    await p.bot.update({ where: { id: bot.id }, data: { dailyCheckIns: true } });
    const item = await p.scratchpadItem.create({
      data: {
        spaceId,
        userId,
        botId: bot.id,
        title: "Review unfinished work",
        notes: "Synthetic private notes",
        status: "open",
        updatedAt: new Date(now.getTime() - 48 * 60 * 60 * 1000),
      },
    });
    return {
      ...actor,
      botId: bot.id,
      threadId: bot.threadId,
      itemId: item.id,
      organizationId: space.organizationId,
    };
  }
  type Seed = Awaited<ReturnType<typeof seed>>;
  const sweep = () =>
    reconcileStrategicInitiatives({ prisma: handles.prisma, jobs, now, pageSize: 2 });
  async function runFor(
    seed: Seed,
    options: { trigger?: string; status?: string; ageHours?: number; checkIn?: boolean } = {},
  ) {
    const task = await p.task.create({
      data: { ...scope(seed), prompt: "Synthetic task", status: options.status ?? "completed" },
    });
    return p.run.create({
      data: {
        ...scope(seed),
        taskId: task.id,
        status: options.status ?? "completed",
        trigger: options.trigger ?? "routine",
        createdAt: new Date(now.getTime() - (options.ageHours ?? 0) * 60 * 60 * 1000),
        clientNonce: options.checkIn ? `strategic-initiative:${seed.botId}:fixture` : undefined,
      },
    });
  }
  function scope(seed: Seed) {
    return {
      spaceId: seed.spaceId,
      userId: seed.userId,
      botId: seed.botId,
      threadId: seed.threadId,
    };
  }
  async function checkIn(seed: Seed) {
    expect(await sweep()).toBe(1);
    return p.run.findFirstOrThrow({
      where: { botId: seed.botId, clientNonce: { startsWith: "strategic-initiative:" } },
    });
  }
  it("leaves new bots opted out and walks multiple isolated owners", async () => {
    const a = await seed(),
      b = await seed(),
      c = await seed();
    await p.bot.update({ where: { id: a.botId }, data: { dailyCheckIns: false } });
    expect(await sweep()).toBe(2);
    const tasks = await p.task.findMany({ where: { botId: { in: [b.botId, c.botId] } } });
    expect(tasks).toHaveLength(2);
    expect(tasks.map((task) => task.userId).sort()).toEqual([b.userId, c.userId].sort());
    expect(
      await runAsTenant(a, () => handles.prisma.task.findMany({ where: { botId: b.botId } })),
    ).toEqual([]);
  });
  it.each([
    "disabled",
    "archived",
    "fresh",
    "closed",
    "space claim",
    "organization claim",
    "membership",
  ])("does not queue after %s", async (reason) => {
    const a = await seed();
    if (reason === "disabled")
      await p.bot.update({ where: { id: a.botId }, data: { dailyCheckIns: false } });
    if (reason === "archived")
      await p.bot.update({ where: { id: a.botId }, data: { archivedAt: now } });
    if (reason === "fresh")
      await p.scratchpadItem.update({ where: { id: a.itemId }, data: { updatedAt: now } });
    if (reason === "closed")
      await p.scratchpadItem.update({ where: { id: a.itemId }, data: { status: "done" } });
    if (reason.endsWith("claim"))
      await p.space.update({
        where: { id: a.spaceId },
        data: {
          deletingAt: new Date(0),
          deletionClaimId:
            reason === "organization claim"
              ? "organization-deletion:expired"
              : "expired-space-claim",
        },
      });
    if (reason === "membership")
      await p.member.deleteMany({ where: { organizationId: a.organizationId, userId: a.userId } });
    expect(await sweep()).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });
  it.each([
    { status: "running", trigger: "user", ageHours: 0, checkIn: false, count: 0 },
    { status: "running", trigger: "background_helper", ageHours: 0, checkIn: false, count: 1 },
    { status: "completed", ageHours: 23, checkIn: true, count: 0 },
    { status: "completed", ageHours: 25, checkIn: true, count: 1 },
    { status: "failed", ageHours: 6 * 24, checkIn: true, count: 0 },
    { status: "failed", ageHours: 8 * 24, checkIn: true, count: 1 },
  ])("applies cadence and active-work eligibility: %j", async (options) => {
    const a = await seed();
    await runFor(a, options);
    expect(await sweep()).toBe(options.count);
  });
  it("serializes concurrent sweeps and leaves one durable run after a failed wake", async () => {
    const a = await seed();
    enqueue.mockRejectedValueOnce(new Error("synthetic unavailable queue"));
    const counts = await Promise.all([sweep(), sweep()]);
    expect(counts.reduce((sum, value) => sum + value, 0)).toBe(1);
    expect(await p.run.count({ where: { botId: a.botId } })).toBe(1);
    expect(await p.task.count({ where: { botId: a.botId } })).toBe(1);
  });
  it("does not repeat a pending follow-up", async () => {
    const a = await seed();
    const routine = await p.routine.create({
      data: {
        ...scope(a),
        name: "Follow up",
        prompt: "Check later",
        crons: ["@once"],
        timezone: "UTC",
        active: true,
      },
    });
    await p.scratchpadItem.update({
      where: { id: a.itemId },
      data: { notes: `Covered by ${routine.id}`, updatedAt: new Date(0) },
    });
    expect(await sweep()).toBe(0);
  });
  it("completes a silent run without writing inferred files or memory", async () => {
    const a = await seed();
    const run = await checkIn(a);
    await p.task.update({
      where: { id: run.taskId },
      data: { prompt: "remember this synthetic note" },
    });
    const beforeMemory = await p.memoryDocument.findMany({ where: { botId: a.botId } });
    const memory = vi.spyOn(handles.sandbox, "writeFile");
    vi.spyOn(handles.runtime, "run").mockImplementation(async function* () {
      yield { type: "done", text: "NO_RESPONSE" };
    });
    await handles.executor.continueRun(run.id, "daily-check-in-fixture");
    expect(await p.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "completed",
    });
    expect(memory).not.toHaveBeenCalled();
    expect(await p.memoryDocument.findMany({ where: { botId: a.botId } })).toEqual(beforeMemory);
    expect(await p.message.count({ where: { runId: run.id } })).toBe(0);
  });
  it("rejects invented effectful calls in the actual executor", async () => {
    const a = await seed();
    const run = await checkIn(a);
    const write = vi.spyOn(handles.sandbox, "writeFile");
    const shell = vi.spyOn(handles.sandbox, "execute");
    const provision = vi.spyOn(handles.sandbox, "provision");
    vi.spyOn(handles.runtime, "run").mockImplementation(async function* (request) {
      expect(
        request.tools
          ?.map((tool) => tool.name)
          .every((name) => ["ask_user", "message_user"].includes(name)),
      ).toBe(true);
      for (const name of [
        "shell",
        "write_file",
        "gmail_send",
        "catalog_execute",
        "spawn_agent",
        "update_bot",
      ])
        yield {
          type: "tool",
          name,
          args: {
            command: "echo forbidden-daily-check-in",
            path: "forbidden.txt",
            content: "forbidden",
            botId: a.botId,
            name: "Forbidden",
          },
          executionId: `synthetic-${name}`,
        };
      yield { type: "done", text: "NO_RESPONSE" };
    });
    await handles.executor.continueRun(run.id, "daily-check-in-fixture");
    expect(await p.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "completed",
    });
    expect(write).not.toHaveBeenCalled();
    expect(shell).not.toHaveBeenCalled();
    expect(provision).not.toHaveBeenCalled();
    const audit = await p.event.findMany({
      where: { runId: run.id, type: "agent.tool.completed" },
    });
    expect(audit).toHaveLength(6);
    for (const entry of audit)
      expect(entry.payload).toMatchObject({
        outcome: "error",
        error: "Daily check-ins may only ask a question or send an update.",
      });
    expect(await p.externalEffect.count({ where: { runId: run.id } })).toBe(0);
  });
  it.each([false, true])(
    "applies question-tool policy to runtime ask events (disabled: %s)",
    async (disabled) => {
      const a = await seed();
      const run = await checkIn(a);
      if (disabled)
        await p.bot.update({
          where: { id: a.botId },
          data: { disabledBuiltinTools: ["ask_user"] },
        });
      vi.spyOn(handles.runtime, "run").mockImplementation(async function* () {
        yield {
          type: "ask",
          text: "What should happen next?",
          actions: [{ id: "reply", label: "Reply" }],
        };
      });
      await handles.executor.continueRun(run.id, "daily-check-in-fixture");
      expect(await p.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
        status: disabled ? "failed" : "waiting_input",
      });
      const messages = await p.message.findMany({ where: { runId: run.id } });
      expect(
        messages.some((message) =>
          JSON.stringify(message.blocks).includes("What should happen next?"),
        ),
      ).toBe(!disabled);
    },
  );
  it("blocks runtime takeover events before they can pause a check-in", async () => {
    const a = await seed();
    const run = await checkIn(a);
    vi.spyOn(handles.runtime, "run").mockImplementation(async function* () {
      yield { type: "takeover", reason: "synthetic takeover" };
    });
    await handles.executor.continueRun(run.id, "daily-check-in-fixture");
    expect(await p.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "failed",
    });
    expect(await p.event.count({ where: { runId: run.id, type: "run.takeover" } })).toBe(0);
  });
  it("skips queued check-ins after the user opts out", async () => {
    const a = await seed();
    const run = await checkIn(a);
    await p.bot.update({ where: { id: a.botId }, data: { dailyCheckIns: false } });
    const runtime = vi.spyOn(handles.runtime, "run");
    await handles.executor.continueRun(run.id, "daily-check-in-fixture");
    expect(runtime).not.toHaveBeenCalled();
    expect(await p.run.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "completed",
    });
  });
});
