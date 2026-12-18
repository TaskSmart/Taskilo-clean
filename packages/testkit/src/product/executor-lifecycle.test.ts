import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  acquireComputerExecutionLease,
  acquireDedicatedScreenLeaseFence,
  ComputerBusyError,
  createRunExecutor,
  DestinationEmulator,
  EncryptedSecretStore,
  LocalAgentHomeStore,
  releaseComputerExecutionLease,
  returnHelperOutcome,
  startBackgroundHelper,
} from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import { approvalEffectKey } from "@rakazo/core/node/approval-effect-key";
import {
  asSystem,
  createDb,
  createThreadEvents,
  createThreadMessage,
  drainUnscopedDatabaseAccess,
  loadRunHistoryMessages,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { discardBotIntroFromCreate } from "../discard-bot-intro.js";

process.env.WAKEUP_DRIVER = "memory";

process.env.SANDBOX_PROVIDER = "fake";

process.env.AGENT_RUNTIME = "scripted";

const helperJobs = {
  enqueue: async () => undefined,
  enqueueIn: async () => undefined,
  enqueueManyIn: async () => undefined,
  cancel: async () => undefined,
  cancelIn: async () => undefined,
  close: async () => undefined,
};

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

const describeIntegration = hasDb ? describe : describe.skip;

describeIntegration("run executor lifecycle", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;

  let applicationPrisma: Awaited<ReturnType<typeof createApp>>["prisma"];

  let db: Awaited<ReturnType<typeof createApp>>["prisma"];

  const destination = new DestinationEmulator();

  const dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-executor-lifecycle-"));

  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      connectors: [destination],
    });
    applicationPrisma = handles.prisma;
    db = asSystem(applicationPrisma, "executor lifecycle fixture");
    handles.prisma = asSystem(applicationPrisma, "executor lifecycle fixture");
  });

  // Direct event calls represent an authenticated caller; the executor tests
  // below use the original client and must establish their own worker context.
  function tenantEvents(scope: { spaceId: string; userId: string }) {
    const events = createThreadEvents(applicationPrisma);
    return new Proxy(events, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        return typeof value === "function"
          ? (...args: unknown[]) => runAsTenant(scope, () => Reflect.apply(value, target, args))
          : value;
      },
    });
  }

  afterAll(async () => {
    await handles?.stop();
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
    rmSync(dataDir, { recursive: true, force: true });
  });

  it.each([
    { label: "user", trigger: "user", role: "user", canRead: true },
    { label: "user-follow-up", trigger: "follow_up", role: "user", canRead: true },
    { label: "bot-follow-up", trigger: "follow_up", role: "bot", canRead: false },
  ] as const)("scopes meeting transcript access for $label chat turns", async (scenario) => {
    const question = "What happened in the meeting before these?";
    const seeded = await seedRun(`meeting-${scenario.label}`, question);
    const source = await runAsSystem("test fixture", () =>
      createThreadMessage(handles.prisma, {
        threadId: seeded.thread.id,
        role: scenario.role,
        blocks: [{ kind: "text", text: question }],
      }),
    );
    await db.run.update({
      where: { id: seeded.run.id },
      data: { trigger: scenario.trigger, sourceMessageId: source.id },
    });
    const closedAt = new Date(Date.now() - 60000);
    const identity = {
      spaceId: seeded.me.spaceId,
      userId: seeded.me.userId,
      botId: seeded.bot.id,
      provider: "emulator",
      platform: "google_meet",
      shareTranscript: true,
      expiresAt: new Date(),
    };
    const meeting = await db.meetingSession.create({
      data: {
        ...identity,
        status: "ready",
        transcript: JSON.stringify([
          { speaker: "Sam", startMs: 0, text: "The deadline is Friday." },
        ]),
        closedAt,
      },
    });
    await db.meetingSession.createMany({
      data: Array.from({ length: 5 }, (_, index) => ({
        ...identity,
        status: "processing",
        closedAt: new Date(closedAt.getTime() + (index + 1) * 1000),
      })),
    });
    const originalRun = handles.runtime.run.bind(handles.runtime);
    const read = vi.fn();
    const runtime = vi
      .spyOn(handles.runtime, "run")
      .mockImplementation(async function* (request, context) {
        if (request.runId !== seeded.run.id) {
          yield* originalRun(request, context);
          return;
        }
        const toolNames = request.tools.map(({ name }) => name);
        read(request.prompt, toolNames);
        if (!scenario.canRead) {
          yield { type: "done", text: "Done." };
          return;
        }
        yield {
          type: "tool",
          name: "read_meeting_transcript",
          args: { meeting_id: meeting.id },
          executionId: "read-meeting",
        };
        yield { type: "done", text: "The deadline is Friday." };
      });
    try {
      await runAsTenant(seeded.me, () =>
        handles.executor.continueRun(seeded.run.id, "meeting-worker"),
      );
      if (!scenario.canRead) {
        expect(read).toHaveBeenCalledWith(
          expect.not.stringContaining(meeting.id),
          expect.not.arrayContaining(["read_meeting_transcript"]),
        );
        return;
      }
      expect(read).toHaveBeenCalledWith(
        expect.stringContaining(meeting.id),
        expect.arrayContaining(["read_meeting_transcript"]),
      );
      const completion = await db.event.findFirstOrThrow({
        where: { runId: seeded.run.id, type: "agent.tool.completed" },
      });
      expect(completion.payload).toMatchObject({
        name: "read_meeting_transcript",
        outcome: "succeeded",
      });
    } finally {
      runtime.mockRestore();
    }
  });

  it("allows only one worker to claim a queued run", async () => {
    const seeded = await seedRun("concurrent", "Say hello briefly");
    await Promise.all([
      runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      ),
      runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-b"),
      ),
    ]);
    const [run, attempts] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findMany({ where: { runId: seeded.run.id } }),
    ]);
    expect(run.status).toBe("completed");
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ fence: 1, status: "completed" });
  });

  it("hands back a database-interrupted turn and completes it with a new fenced attempt", async () => {
    const seeded = await seedRun("database-handback", "Say hello briefly");
    const original = handles.runtime.run.bind(handles.runtime);
    let first = true;
    const runtime = vi.spyOn(handles.runtime, "run").mockImplementation(async function* (...args) {
      if (first && args[0].runId === seeded.run.id) {
        first = false;
        throw Object.assign(new Error("synthetic failover"), { code: "57P01" });
      }
      yield* original(...args);
    });
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "outage-worker"),
      );
      const handedBack = await handles.prisma.run.findUniqueOrThrow({
        where: { id: seeded.run.id },
      });
      expect(handedBack).toMatchObject({ status: "queued", error: null, leaseOwner: null });
      expect(handedBack.wakeAt).toBeInstanceOf(Date);
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, handedBack.wakeAt!.getTime() - Date.now()) + 10),
      );
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "recovery-worker"),
      );
      await handles.awaitIdle?.();
      const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } });
      expect(run).toMatchObject({ status: "completed", error: null, leaseFence: 2, wakeAt: null });
      expect(
        await handles.prisma.attempt.findMany({
          where: { runId: run.id },
          orderBy: { fence: "asc" },
          select: { status: true },
        }),
      ).toEqual([{ status: "interrupted" }, { status: "completed" }]);
      expect(
        runtime.mock.calls.filter(([request]) => request.runId === seeded.run.id),
      ).toHaveLength(2);
    } finally {
      runtime.mockRestore();
    }
  });

  it.each([false, true])(
    "retries an actual fenced final write without rerunning work (cancelled: %s)",
    async (cancelled) => {
      const seeded = await seedRun(`database-finalize-${cancelled}`, "Say hello briefly");
      const events = createThreadEvents(applicationPrisma);
      let first = true;
      const finalizeRun = vi.fn<typeof events.finalizeRun>(async (input) => {
        if (first) {
          first = false;
          if (cancelled)
            await handles.prisma.run.update({
              where: { id: input.runId },
              data: { status: "cancelled" },
            });
          throw Object.assign(new Error("synthetic failover"), { code: "57P01" });
        }
        return events.finalizeRun(input);
      });
      const runtime = vi.spyOn(handles.runtime, "run");
      const executor = createRunExecutor({
        prisma: applicationPrisma,
        runtime: handles.runtime,
        sandbox: handles.sandbox,
        home: new LocalAgentHomeStore(dataDir),
        memory: { read: async () => ({ documents: [] }) },
        memoryProviders: { resolve: async () => null },
        events: { ...events, finalizeRun },
        jobs: helperJobs,
        secrets: [],
      } as unknown as Parameters<typeof createRunExecutor>[0]);
      try {
        await runAsSystem("background job run.continue", () =>
          executor.continueRun(seeded.run.id, "finalize-worker"),
        );
        expect(
          runtime.mock.calls.filter(([request]) => request.runId === seeded.run.id),
        ).toHaveLength(1);
        expect(finalizeRun).toHaveBeenCalledTimes(2);
        expect(finalizeRun.mock.calls[0]).toEqual(finalizeRun.mock.calls[1]);
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
        ).toMatchObject({ status: cancelled ? "cancelled" : "completed", error: null });
        expect(await handles.prisma.attempt.count({ where: { runId: seeded.run.id } })).toBe(1);
        expect(
          await handles.prisma.event.count({
            where: { runId: seeded.run.id, type: "run.completed" },
          }),
        ).toBe(cancelled ? 0 : 1);
      } finally {
        runtime.mockRestore();
      }
    },
  );

  it("reclaims an expired running lease with a higher fence", async () => {
    const seeded = await seedRun("expired", "Say hello briefly", {
      status: "running",
      leaseOwner: "dead-worker",
      leaseFence: 7,
      modelPinned: true,
      modelProvider: "scripted",
      modelId: "scripted",
      leaseExpiresAt: new Date(Date.now() - 60000),
      startedAt: new Date(Date.now() - 120000),
    });
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "recovery-worker"),
    );
    const [run, attempts] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findMany({ where: { runId: seeded.run.id } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null });
    expect(run.leaseFence).toBe(8);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({ fence: 8, status: "completed" });
  });

  it.each(["completed", "cancelled"])("does not rerun a %s run", async (status) => {
    const seeded = await seedRun(`terminal-${status}`, "write a destination record", {
      status,
      completedAt: new Date(),
    });
    const recordsBefore = destination.records.length;
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "late-worker"),
    );
    expect(await db.attempt.count({ where: { runId: seeded.run.id } })).toBe(0);
    expect(destination.records).toHaveLength(recordsBefore);
    await expect(db.run.findUniqueOrThrow({ where: { id: seeded.run.id } })).resolves.toMatchObject(
      { status },
    );
  });

  it("records an uncertain result without replaying an interrupted external effect", async () => {
    const prompt = "write this to the destination crm as a note";
    const seeded = await seedRun("uncertain-effect", prompt);
    const args = { collection: "notes", title: "Taskilo result", body: prompt };
    const executionId = approvalEffectKey(seeded.run.id, "destination.write", args);
    await handles.prisma.externalEffect.create({
      data: {
        spaceId: seeded.me.spaceId,
        runId: seeded.run.id,
        kind: "destination.write",
        idempotencyKey: executionId,
        status: "executing",
        request: args,
      },
    });
    const recordsBefore = destination.records.length;
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "retry-worker"),
    );
    const [run, attempt, effect] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findFirstOrThrow({ where: { runId: seeded.run.id } }),
      handles.prisma.externalEffect.findUniqueOrThrow({ where: { idempotencyKey: executionId } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null });
    expect(attempt).toMatchObject({ status: "completed", error: null });
    expect(effect).toMatchObject({
      status: "uncertain",
      result: expect.objectContaining({ uncertain: true }),
    });
    expect(destination.records).toHaveLength(recordsBefore);
    expect(
      await handles.prisma.event.count({
        where: { runId: seeded.run.id, type: "effect.reconciled" },
      }),
    ).toBe(1);
  });

  it("recreates the approval pause when an intended effect was interrupted before the card", async () => {
    const prompt = "write this to the destination crm as a note";
    const seeded = await seedRun("interrupted-before-approval", prompt);
    const args = { collection: "notes", title: "Taskilo result", body: prompt };
    const executionId = approvalEffectKey(seeded.run.id, "destination.write", args);
    const effect = await handles.prisma.externalEffect.create({
      data: {
        spaceId: seeded.me.spaceId,
        runId: seeded.run.id,
        kind: "destination.write",
        idempotencyKey: executionId,
        status: "intended",
        request: args,
      },
    });
    await handles.prisma.actionApprovalRule.create({
      data: {
        spaceId: seeded.me.spaceId,
        createdByUserId: seeded.me.userId,
        effect: "require_approval",
        matchKind: "tool",
        matchValue: "destination.write",
      },
    });
    const recordsBefore = destination.records.length;
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "retry-worker"),
    );
    const [run, attempt, message] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findFirstOrThrow({ where: { runId: seeded.run.id } }),
      handles.prisma.message.findFirstOrThrow({
        where: { runId: seeded.run.id, role: "bot" },
        orderBy: { seq: "desc" },
      }),
    ]);
    expect(run.status).toBe("waiting_input");
    expect(attempt.status).toBe("waiting_input");
    expect(message.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "ask", approvalEffectId: effect.id, status: "pending" }),
      ]),
    );
    expect(destination.records).toHaveLength(recordsBefore);
  });

  it("fences concurrent terminal commits so only one final message is durable", async () => {
    const seeded = await seedRun("terminal-fence", "finish once", {
      status: "running",
      leaseOwner: "terminal-worker",
      leaseFence: 4,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 4, status: "running" },
    });
    const events = tenantEvents(seeded.me);
    const input = {
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "terminal-worker",
      leaseFence: 4,
      outcome: "completed" as const,
      blocks: [{ kind: "text" as const, text: "the one final answer" }],
    };
    const results = await Promise.all([events.finalizeRun(input), events.finalizeRun(input)]);
    expect(results.filter((result) => result === false)).toHaveLength(1);
    expect(results.filter(Boolean)).toEqual([{ continuationRunId: null }]);
    const [run, storedAttempt, task, messages, terminalEvents] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      handles.prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } }),
      handles.prisma.task.findUniqueOrThrow({ where: { id: seeded.task.id } }),
      handles.prisma.message.findMany({ where: { runId: seeded.run.id } }),
      handles.prisma.event.findMany({
        where: {
          runId: seeded.run.id,
          type: { in: ["thread.message.created", "run.completed"] },
        },
        orderBy: { seq: "asc" },
      }),
    ]);
    expect(run).toMatchObject({ status: "completed", leaseOwner: null, leaseExpiresAt: null });
    expect(storedAttempt.status).toBe("completed");
    expect(task.status).toBe("completed");
    expect(messages).toHaveLength(1);
    expect(terminalEvents.map((event) => event.type)).toEqual([
      "thread.message.created",
      "run.completed",
    ]);
  });

  it("rolls back every terminal write when the atomic commit fails", async () => {
    const seeded = await seedRun("terminal-rollback", "do not partially finish", {
      status: "running",
      leaseOwner: "rollback-worker",
      leaseFence: 9,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 9, status: "running" },
    });
    const events = tenantEvents(seeded.me);
    await expect(
      events.finalizeRun({
        spaceId: seeded.me.spaceId,
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        runId: seeded.run.id,
        taskId: seeded.task.id,
        attemptId: "missing-attempt",
        leaseOwner: "rollback-worker",
        leaseFence: 9,
        outcome: "completed",
        blocks: [{ kind: "text", text: "must roll back" }],
      }),
    ).rejects.toThrow();
    await expect(
      handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
    ).resolves.toMatchObject({ status: "running", leaseOwner: "rollback-worker" });
    await expect(
      handles.prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } }),
    ).resolves.toMatchObject({ status: "running", finishedAt: null });
    await expect(
      handles.prisma.task.findUniqueOrThrow({ where: { id: seeded.task.id } }),
    ).resolves.toMatchObject({ status: "queued" });
    expect(await handles.prisma.message.count({ where: { runId: seeded.run.id } })).toBe(0);
    expect(await handles.prisma.event.count({ where: { runId: seeded.run.id } })).toBe(0);
  });

  it("coalesces steering that races finalization into one durable continuation", async () => {
    const seeded = await seedRun("steering-race", "start the analysis", {
      status: "running",
      leaseOwner: "steering-worker",
      leaseFence: 3,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 3, status: "running" },
    });
    const events = tenantEvents(seeded.me);
    for (const text of ["Use the revised data.", "Keep it concise."]) {
      await events.sendUserMessage({
        spaceId: seeded.me.spaceId,
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        userId: seeded.me.userId,
        blocks: [{ kind: "text", text }],
        prompt: text,
        trigger: "follow_up",
      });
    }
    const finalized = await events.finalizeRun({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "steering-worker",
      leaseFence: 3,
      outcome: "completed",
      blocks: [{ kind: "text", text: "Initial answer" }],
    });
    if (!finalized) throw new Error("Expected the active run to finalize");
    const continuationRunId = finalized.continuationRunId;
    expect(continuationRunId).toEqual(expect.any(String));
    const [continuation, steering] = await Promise.all([
      handles.prisma.run.findUniqueOrThrow({
        where: { id: continuationRunId! },
        include: { task: true },
      }),
      handles.prisma.steeringMessage.findMany({
        where: { botId: seeded.bot.id },
        orderBy: { message: { seq: "asc" } },
      }),
    ]);
    expect(continuation).toMatchObject({ status: "queued", trigger: "follow_up" });
    expect(continuation.task.prompt).toBe("Respond to the user's steering context.");
    expect(steering).toHaveLength(2);
    expect(steering).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ runId: continuationRunId, claimedAt: null }),
        expect.objectContaining({ runId: continuationRunId, claimedAt: null }),
      ]),
    );
    const userMessages = await handles.prisma.message.findMany({
      where: { threadId: seeded.thread.id, role: "user" },
      orderBy: { seq: "asc" },
    });
    expect(userMessages).toHaveLength(2);
    expect(userMessages[0]!.seq).toBeLessThan(userMessages[1]!.seq);
  });

  it.each([
    { claim: false, fresh: false, outcome: "failed" as const },
    { claim: true, fresh: false, outcome: "failed" as const },
    { claim: false, fresh: true, outcome: "failed" as const },
    { claim: true, fresh: true, outcome: "failed" as const },
    { claim: true, fresh: false, outcome: "completed" as const },
  ])("bounds steering recovery ($claim, $fresh, $outcome)", async ({ claim, fresh, outcome }) => {
    const seeded = await seedRun(`steering-${claim}-${fresh}-${outcome}`, "start the analysis", {
      status: "running",
      leaseOwner: "failure-worker",
      leaseFence: 4,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const attempt = await handles.prisma.attempt.create({
      data: { runId: seeded.run.id, fence: 4, status: "running" },
    });
    const events = tenantEvents(seeded.me);
    await events.sendUserMessage({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      userId: seeded.me.userId,
      blocks: [{ kind: "text", text: "Recover this context." }],
      prompt: "Recover this context.",
      trigger: "follow_up",
    });
    await expect(
      events.claimSteering({
        threadId: seeded.thread.id,
        botId: seeded.bot.id,
        runId: seeded.run.id,
        leaseOwner: "failure-worker",
        leaseFence: 4,
        seenIds: [],
      }),
    ).resolves.toHaveLength(1);
    const finalized = await events.finalizeRun({
      spaceId: seeded.me.spaceId,
      threadId: seeded.thread.id,
      botId: seeded.bot.id,
      runId: seeded.run.id,
      taskId: seeded.task.id,
      attemptId: attempt.id,
      leaseOwner: "failure-worker",
      leaseFence: 4,
      outcome: "failed",
      error: "provider failed",
    });
    if (!finalized) throw new Error("Expected the failed run to finalize");
    const continuationRunId = finalized.continuationRunId;
    expect(continuationRunId).toEqual(expect.any(String));
    await expect(
      handles.prisma.run.findUniqueOrThrow({
        where: { id: continuationRunId! },
        include: { task: true },
      }),
    ).resolves.toMatchObject({
      status: "queued",
      trigger: "follow_up",
      task: { prompt: "Respond to the user's steering context." },
    });
    await expect(
      handles.prisma.steeringMessage.findFirstOrThrow({ where: { botId: seeded.bot.id } }),
    ).resolves.toMatchObject({ runId: continuationRunId, claimedAt: null });
    const lease = { leaseOwner: "failure-worker", leaseFence: 1 };
    async function startContinuation(runId: string) {
      const run = await handles.prisma.run.update({
        where: { id: runId },
        data: { status: "running", ...lease },
      });
      const attempt = await handles.prisma.attempt.create({
        data: { runId, fence: lease.leaseFence, status: "running" },
      });
      return {
        spaceId: run.spaceId,
        botId: run.botId,
        threadId: run.threadId,
        taskId: run.taskId,
        runId,
        attemptId: attempt.id,
        ...lease,
      };
    }
    const continuation = await startContinuation(continuationRunId!);
    if (claim) {
      await expect(events.claimSteering({ ...continuation, seenIds: [] })).resolves.toHaveLength(1);
    }
    // A failure before claimSteering (such as missing model configuration) must also stop.
    const freshMessage = fresh
      ? await events.sendUserMessage({
          spaceId: seeded.me.spaceId,
          threadId: seeded.thread.id,
          botId: seeded.bot.id,
          userId: seeded.me.userId,
          blocks: [{ kind: "text", text: "Try this new instruction." }],
          prompt: "Try this new instruction.",
          trigger: "follow_up",
        })
      : null;
    const recovered = await events.finalizeRun({
      ...continuation,
      ...(outcome === "completed"
        ? { outcome, blocks: [] }
        : { outcome, error: "provider failed" }),
    });
    if (!recovered) throw new Error("Expected the continuation to finalize");
    if (freshMessage) {
      expect(recovered.continuationRunId).toEqual(expect.any(String));
      const next = await startContinuation(recovered.continuationRunId!);
      await expect(events.claimSteering({ ...next, seenIds: [] })).resolves.toEqual([
        expect.objectContaining({ messageId: freshMessage.messageId }),
      ]);
      await expect(
        events.finalizeRun({ ...next, outcome: "failed", error: "provider failed" }),
      ).resolves.toEqual({ continuationRunId: null });
    } else {
      expect(recovered.continuationRunId).toBeNull();
    }
    expect(
      await handles.prisma.run.count({
        where: { botId: seeded.bot.id, trigger: { not: "created" } },
      }),
    ).toBe(fresh ? 3 : 2);
    expect(
      await handles.prisma.run.count({ where: { botId: seeded.bot.id, status: "queued" } }),
    ).toBe(0);
    // Settled steering cannot be reclaimed by unrelated future runs; chat history is retained.
    expect(
      await handles.prisma.steeringMessage.count({ where: { botId: seeded.bot.id, runId: null } }),
    ).toBe(0);
    expect(
      await handles.prisma.message.count({ where: { threadId: seeded.thread.id, role: "user" } }),
    ).toBe(fresh ? 2 : 1);
    if (outcome === "completed") {
      expect(await handles.prisma.steeringMessage.count({ where: { botId: seeded.bot.id } })).toBe(
        0,
      );
    }
  });

  it("discards pending steering when the user stops active work", async () => {
    const seeded = await seedRun("steering-stop", "keep working", {
      status: "running",
      leaseOwner: "stop-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    await rpc(seeded.cookie, "threads/send", {
      botId: seeded.bot.id,
      text: "Context that should stop with the run.",
      clientNonce: `stop-steering-${stamp}`,
    });
    await rpc(seeded.cookie, "threads/stop", { botId: seeded.bot.id });
    await expect(db.run.findUniqueOrThrow({ where: { id: seeded.run.id } })).resolves.toMatchObject(
      { status: "cancelled" },
    );
    expect(await db.steeringMessage.count({ where: { botId: seeded.bot.id } })).toBe(0);
    expect(
      await db.run.count({
        where: { threadId: seeded.thread.id, trigger: { not: "created" } },
      }),
    ).toBe(1);
  });

  it("turns a regular bot-thread send during active work into steering", async () => {
    const seeded = await seedRun("bot-steering-send", "keep working", {
      status: "running",
      leaseOwner: "busy-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const steeringInput = {
      botId: seeded.bot.id,
      text: "Use this additional context.",
      clientNonce: `bot-steering-${stamp}`,
    };
    await rpc(seeded.cookie, "threads/send", steeringInput);
    await rpc(seeded.cookie, "threads/send", steeringInput);
    expect(
      await db.run.count({
        where: { threadId: seeded.thread.id, trigger: { not: "created" } },
      }),
    ).toBe(1);
    expect(
      await db.message.count({
        where: { threadId: seeded.thread.id, clientNonce: steeringInput.clientNonce },
      }),
    ).toBe(1);
    await expect(
      db.steeringMessage.findFirstOrThrow({
        where: { botId: seeded.bot.id, message: { threadId: seeded.thread.id } },
      }),
    ).resolves.toMatchObject({ runId: seeded.run.id, claimedAt: null });
  });

  it("turns a send during waiting takeover into steering", async () => {
    const seeded = await seedRun("bot-steering-takeover", "keep working", {
      status: "waiting_takeover",
    });
    const steeringInput = {
      botId: seeded.bot.id,
      text: "Skip that and tell me what you were going to check.",
      clientNonce: `bot-steering-takeover-${stamp}`,
    };
    await rpc(seeded.cookie, "threads/send", steeringInput);
    await rpc(seeded.cookie, "threads/send", steeringInput);
    expect(
      await db.run.count({
        where: { threadId: seeded.thread.id, trigger: { not: "created" } },
      }),
    ).toBe(1);
    expect(
      await db.message.count({
        where: { threadId: seeded.thread.id, clientNonce: steeringInput.clientNonce },
      }),
    ).toBe(1);
    await expect(
      db.steeringMessage.findFirstOrThrow({
        where: { botId: seeded.bot.id, message: { threadId: seeded.thread.id } },
      }),
    ).resolves.toMatchObject({ runId: seeded.run.id });
  });

  it("applies the same no-parallel-run rule to the targeted group member", async () => {
    const cookie = await signup(
      `executor-group-steering-${stamp}@rakazo.test`,
      "Executor group steering",
    );
    const me = await rpc<{
      userId: string;
      spaceId: string;
    }>(cookie, "me");
    const botA = await rpc<{
      id: string;
    }>(cookie, "bots/create", {
      name: "Group lead",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const botB = await rpc<{
      id: string;
    }>(cookie, "bots/create", {
      name: "Group helper",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const group = await rpc<{
      id: string;
    }>(cookie, "groups/create", {
      name: "Steering group",
      botIds: [botA.id, botB.id],
    });
    const thread = await db.thread.findUniqueOrThrow({ where: { groupId: group.id } });
    const member = await db.chatGroupMember.findFirstOrThrow({
      where: { groupId: group.id },
      orderBy: { createdAt: "asc" },
    });
    const task = await db.task.create({
      data: {
        spaceId: me.spaceId,
        botId: member.botId,
        threadId: thread.id,
        userId: me.userId,
        prompt: "keep working",
        status: "queued",
      },
    });
    const activeRun = await db.run.create({
      data: {
        spaceId: me.spaceId,
        botId: member.botId,
        threadId: thread.id,
        taskId: task.id,
        userId: me.userId,
        status: "running",
        trigger: "user",
        leaseOwner: "group-worker",
        leaseFence: 1,
        leaseExpiresAt: new Date(Date.now() + 60000),
        startedAt: new Date(),
      },
    });
    await rpc(cookie, "threads/send", {
      groupId: group.id,
      text: "Use this group context.",
      mentions: [{ kind: "bot", id: member.botId }],
      clientNonce: `group-steering-${stamp}`,
    });
    expect(await db.run.count({ where: { threadId: thread.id } })).toBe(1);
    await expect(
      db.steeringMessage.findFirstOrThrow({
        where: { botId: member.botId, message: { threadId: thread.id } },
      }),
    ).resolves.toMatchObject({ runId: activeRun.id, claimedAt: null });
    const otherBotId = botA.id === member.botId ? botB.id : botA.id;
    const mixedInput = {
      groupId: group.id,
      text: "Use both agents.",
      mentions: [
        { kind: "bot", id: member.botId },
        { kind: "bot", id: otherBotId },
      ],
      clientNonce: `group-mixed-${stamp}`,
    };
    const first = await rpc<{
      runIds: string[];
    }>(cookie, "threads/send", mixedInput);
    const replay = await rpc<{
      runIds: string[];
    }>(cookie, "threads/send", mixedInput);
    expect(first.runIds).toHaveLength(2);
    expect(replay.runIds).toEqual(first.runIds);
    expect(await db.run.count({ where: { threadId: thread.id } })).toBe(2);
  });

  it("leaves private steering for a private continuation and excludes it from group recovery", async () => {
    const seeded = await seedRun("channel-steering", "Group request", {
      status: "running",
      leaseOwner: "channel-worker",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const scope = { ...seeded.me, threadId: seeded.thread.id, botId: seeded.bot.id };
    const events = createThreadEvents(handles.prisma);
    await runAsSystem("test fixture", () =>
      createThreadMessage(handles.prisma, {
        threadId: seeded.thread.id,
        role: "user",
        blocks: [{ kind: "text", text: "Older private detail" }],
      }),
    );
    const channel = {
      kind: "channel_message" as const,
      provider: "fake",
      channelId: "fake-group",
      fromAddress: "sender",
      fromLabel: "Sender",
      text: "Group request",
      hop: 0,
    };
    const source = await runAsSystem("test fixture", () =>
      createThreadMessage(handles.prisma, {
        threadId: seeded.thread.id,
        role: "user",
        blocks: [channel],
      }),
    );
    await db.run.update({
      where: { id: seeded.run.id },
      data: { trigger: "messaging", sourceMessageId: source.id },
    });
    await runAsSystem("test fixture", () =>
      createThreadMessage(handles.prisma, {
        threadId: seeded.thread.id,
        role: "user",
        blocks: [{ ...channel, channelId: "other-group", text: "Other group detail" }],
      }),
    );
    const privateDm = await runAsSystem("messaging inbound", () =>
      events.sendUserMessage({
        ...scope,
        trigger: "messaging",
        blocks: [{ kind: "text", text: "Private DM detail" }],
        prompt: "Private DM detail",
      }),
    );
    const privateSend = await rpc<{
      runId: string;
    }>(seeded.cookie, "threads/send", {
      botId: seeded.bot.id,
      text: "New private detail",
      clientNonce: `private-channel-${stamp}`,
    });
    expect(privateSend.runId).toBe(seeded.run.id);
    const privateMessage = await db.message.findUniqueOrThrow({
      where: {
        threadId_clientNonce: {
          threadId: seeded.thread.id,
          clientNonce: `private-channel-${stamp}`,
        },
      },
    });
    const publicSend = await runAsSystem("messaging inbound", () =>
      events.sendUserMessage({
        ...scope,
        trigger: "messaging",
        blocks: [{ ...channel, text: "Group follow-up" }],
        prompt: "Group follow-up",
      }),
    );
    const fence = { ...scope, runId: seeded.run.id, leaseOwner: "channel-worker", leaseFence: 1 };
    const claimed = await runAsSystem("background job run.continue", () =>
      events.claimSteering({ ...fence, seenIds: [] }),
    );
    expect(claimed.map((item) => item.messageId)).toEqual([publicSend.messageId]);
    const history = await runAsSystem("background job run.continue", () =>
      loadRunHistoryMessages(handles.prisma, seeded.run, 100, {
        channelId: channel.channelId,
      }),
    );
    expect(history.map((message) => message.id).sort()).toEqual(
      [source.id, publicSend.messageId].sort(),
    );
    const attempt = await db.attempt.create({
      data: { runId: seeded.run.id, fence: 1, status: "running" },
    });
    const result = await runAsSystem("background job run.continue", () =>
      events.finalizeRun({
        ...fence,
        taskId: seeded.task.id,
        attemptId: attempt.id,
        outcome: "completed",
        blocks: [{ kind: "text", text: "Public reply" }],
      }),
    );
    if (result === false || !result.continuationRunId)
      throw new Error("Missing private continuation");
    const continuation = await db.run.findUniqueOrThrow({
      where: { id: result.continuationRunId },
    });
    // The direct-line delivery in the batch keeps the continuation from counting as owner-started.
    expect(continuation).toMatchObject({
      trigger: "messaging",
      sourceMessageId: privateMessage.id,
    });
    const steering = await db.steeringMessage.findUniqueOrThrow({
      where: { messageId_botId: { messageId: privateMessage.id, botId: seeded.bot.id } },
    });
    expect(steering).toMatchObject({ runId: continuation.id, claimedAt: null });
    expect(
      await db.steeringMessage.findUniqueOrThrow({
        where: { messageId_botId: { messageId: privateDm.messageId, botId: seeded.bot.id } },
      }),
    ).toMatchObject({ runId: continuation.id, claimedAt: null });
    // A later group run gets channel inputs, without either run's private context or bot answers.
    expect(
      (
        await runAsSystem("background job run.continue", () =>
          loadRunHistoryMessages(handles.prisma, { ...seeded.run, id: "next-group-run" }, 100, {
            channelId: channel.channelId,
          }),
        )
      )
        .map((message) => message.id)
        .sort(),
    ).toEqual([source.id, publicSend.messageId].sort());
  });

  it("waits out a failover while finishing a turn instead of failing or rerunning it", async () => {
    const seeded = await seedRun("failover-finish", "write a file that says failover-finish");
    await rpc(seeded.cookie, "approvalRules/set", {
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "write_file",
    });
    const failover = await failNext(
      "failover_finish",
      "UPDATE ON runs",
      `NEW.id = '${seeded.run.id}' AND NEW.status = 'completed' AND OLD.status <> 'completed'`,
    );
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      );
      expect(await failover.fired()).toBe(true);
    } finally {
      await failover.drop();
    }
    const [run, attempts] = await Promise.all([
      db.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      db.attempt.findMany({ where: { runId: seeded.run.id } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null, leaseFence: 1 });
    expect(attempts.map(({ fence, status }) => ({ fence, status }))).toEqual([
      { fence: 1, status: "completed" },
    ]);
    expect(await repliesOf(seeded.run.id)).toBe(1);
  });

  it("resumes a turn the database interrupted at once instead of failing it", async () => {
    const seeded = await seedRun("failover-turn", "write a file that says failover-turn");
    await rpc(seeded.cookie, "approvalRules/set", {
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "write_file",
    });
    const failover = await failNext(
      "failover_turn",
      "INSERT ON events",
      `NEW."runId" = '${seeded.run.id}' AND NEW.type = 'agent.tool.called'`,
    );
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      );
      // The interrupted attempt hands the run back, and its next attempt starts at once.
      await expect
        .poll(
          async () => (await db.run.findUniqueOrThrow({ where: { id: seeded.run.id } })).status,
          {
            timeout: 10000,
          },
        )
        .toBe("completed");
      expect(await failover.fired()).toBe(true);
    } finally {
      await failover.drop();
    }
    const [run, attempts] = await Promise.all([
      db.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      db.attempt.findMany({ where: { runId: seeded.run.id }, orderBy: { fence: "asc" } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null, leaseFence: 2 });
    expect(attempts.map(({ fence, status }) => ({ fence, status }))).toEqual([
      { fence: 1, status: "interrupted" },
      { fence: 2, status: "completed" },
    ]);
    expect(await repliesOf(seeded.run.id)).toBe(1);
  });

  it("starts a run again at once when the database fails right after it is claimed", async () => {
    const seeded = await seedRun("failover-claim", "write a file that says failover-claim");
    await rpc(seeded.cookie, "approvalRules/set", {
      effect: "always_allow",
      matchKind: "tool",
      matchValue: "write_file",
    });
    const failover = await failNext(
      "failover_claim",
      "INSERT ON attempts",
      `NEW."runId" = '${seeded.run.id}'`,
    );
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      );
      await expect
        .poll(
          async () => (await db.run.findUniqueOrThrow({ where: { id: seeded.run.id } })).status,
          { timeout: 10000 },
        )
        .toBe("completed");
      expect(await failover.fired()).toBe(true);
    } finally {
      await failover.drop();
    }
    const [run, attempts] = await Promise.all([
      db.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      db.attempt.findMany({ where: { runId: seeded.run.id }, orderBy: { fence: "asc" } }),
    ]);
    expect(run).toMatchObject({ status: "completed", error: null, leaseFence: 2 });
    expect(attempts.map(({ fence, status, error }) => ({ fence, status, error }))).toEqual([
      { fence: 1, status: "setup_failed", error: null },
      { fence: 2, status: "completed", error: null },
    ]);
    expect(await repliesOf(seeded.run.id)).toBe(1);
  });

  it("hands back and counts a run whose setup fails right after it is claimed", async () => {
    const seeded = await seedRun("claim-setup", "write a file that says claim-setup");
    await db.bot.update({ where: { id: seeded.bot.id }, data: { computerId: null } });
    await expect(
      runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      ),
    ).rejects.toThrow("Run setup failed; retrying");
    const [run, attempts] = await Promise.all([
      db.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      db.attempt.findMany({ where: { runId: seeded.run.id }, orderBy: { fence: "asc" } }),
    ]);
    // Not left running under a lease nobody renews: it is due again after a short backoff.
    expect(run).toMatchObject({
      leaseOwner: null,
      leaseExpiresAt: null,
      error: "Run setup failed; retrying",
    });
    expect(attempts[0]).toMatchObject({
      fence: 1,
      status: "setup_failed",
      error: "Bot has no computer",
    });
  });

  it("counts setup failures an earlier release recorded together with its own", async () => {
    const seeded = await seedRun("mixed-setup", "write a file that says mixed-setup", {
      leaseFence: 6,
    });
    await db.bot.update({ where: { id: seeded.bot.id }, data: { computerId: null } });
    await db.attempt.createMany({
      data: [1, 2, 3, 4, 5, 6].map((fence) => ({
        runId: seeded.run.id,
        fence,
        status: "setup_failed",
        error: "Run setup failed; retrying",
        finishedAt: new Date(),
      })),
    });
    const continueRun = () =>
      runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-a"),
      );
    await expect(continueRun()).rejects.toThrow("Run setup failed; retrying");
    expect(await db.run.findUniqueOrThrow({ where: { id: seeded.run.id } })).toMatchObject({
      status: "queued",
    });
    await db.run.update({ where: { id: seeded.run.id }, data: { wakeAt: null } });
    await continueRun();
    const [run, attempts] = await Promise.all([
      db.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      db.attempt.findMany({
        where: { runId: seeded.run.id, fence: { gt: 6 } },
        orderBy: { fence: "asc" },
      }),
    ]);
    expect(run).toMatchObject({ status: "failed", error: "Bot has no computer" });
    expect(attempts.map(({ fence, status, error }) => ({ fence, status, error }))).toEqual([
      { fence: 7, status: "setup_failed", error: "Bot has no computer" },
      { fence: 8, status: "failed", error: "Bot has no computer" },
    ]);
  });

  it("recovers a computer a crashed worker left booting", async () => {
    const seeded = await seedRun("stale-boot", "Say hello briefly");
    const bot = await handles.prisma.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } });
    const computerId = bot.computerId!;
    expect(computerId).toBeTruthy();
    // A worker killed between the boot claim and its own failure handler: the row keeps
    // "booting" and its execution lease is gone. Age the claim stamp past the execution-lease
    // TTL so reclaim treats it as abandoned, not a live mid-provision claim.
    await handles.prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await handles.prisma.computer.update({
      where: { id: computerId },
      data: {
        state: "booting",
        providerRef: "",
        // Matches BOOT_CLAIM_STALE_MS (execution-lease TTL) plus a small cushion.
        updatedAt: new Date(Date.now() - (5 * 60000 + 1000)),
      },
    });
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "worker-stale-boot"),
    );
    const computer = await handles.prisma.computer.findUniqueOrThrow({
      where: { id: computerId },
    });
    expect(computer.state).toBe("running");
    const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } });
    expect(run.status).toBe("completed");
  });

  it("leaves a booting computer alone while its worker still holds the lease", async () => {
    const seeded = await seedRun("live-boot", "write a file that says waited");
    const bot = await db.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } });
    const computerId = bot.computerId!;
    await db.computerExecutionLease.deleteMany({ where: { computerId } });
    await db.computerExecutionLease.create({
      data: {
        computerId,
        botId: "another-bot",
        runId: "run-still-booting",
        fence: 1,
        expiresAt: new Date(Date.now() + 5 * 60000),
      },
    });
    // Age past BOOT_CLAIM_STALE_MS so reclaim reaches the live foreign-lease check
    // instead of refusing on a fresh mid-provision stamp.
    await db.computer.update({
      where: { id: computerId },
      data: {
        state: "booting",
        providerRef: "",
        updatedAt: new Date(Date.now() - (5 * 60000 + 1000)),
      },
    });
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "worker-live-boot"),
      );
      const computer = await db.computer.findUniqueOrThrow({
        where: { id: computerId },
      });
      expect(computer.state).toBe("booting");
      const run = await db.run.findUniqueOrThrow({ where: { id: seeded.run.id } });
      expect(run.status).not.toBe("completed");
    } finally {
      // Shared Postgres journeys reuse one database. Leave this run terminal and the computer
      // unblocked so later suites' reconcilers do not keep retrying a wedged boot forever.
      await db.computerExecutionLease.deleteMany({ where: { computerId } });
      await db.computer.update({
        where: { id: computerId },
        data: { state: "error", providerRef: "" },
      });
      await db.run.updateMany({
        where: { id: seeded.run.id, status: { notIn: ["completed", "failed", "cancelled"] } },
        data: {
          status: "failed",
          error: "test cleanup after live-boot lease check",
          leaseOwner: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
    }
  });

  it("allocates dedicated screen fences monotonically on PostgreSQL and retains the expired tombstone", async () => {
    const seeded = await seedRun(
      "dedicated-screen-fence-postgres",
      "exercise dedicated screen fencing",
      {
        status: "running",
        leaseOwner: "worker-first",
        leaseFence: 1,
        leaseExpiresAt: new Date(Date.now() + 60000),
      },
      "dedicated",
    );
    const activeRunIds = [seeded.run.id];
    try {
      const bot = await db.bot.findUniqueOrThrow({
        where: { id: seeded.bot.id },
        select: { computerId: true, computer: { select: { scope: true } } },
      });
      expect(bot.computer?.scope).toBe("dedicated");
      if (!bot.computerId) throw new Error("Dedicated bot has no assigned computer");
      const computerId = bot.computerId;
      await createRunForBot(seeded, "legacy-screen-fence", {
        status: "completed",
        leaseFence: 7,
        completedAt: new Date(),
      });
      // A mode switch holds the computer first; deletion holds the bot first.
      // Allocation must requeue without waiting in either case (including a locked run).
      for (const locked of ["bot", "computer", "run"] as const) {
        await db.$transaction(async (tx) => {
          if (locked === "bot") {
            await tx.$queryRaw`SELECT id FROM bots WHERE id = ${seeded.bot.id} FOR UPDATE`;
          } else if (locked === "computer") {
            await tx.$queryRaw`SELECT id FROM computers WHERE id = ${computerId} FOR UPDATE`;
          } else {
            await tx.$queryRaw`SELECT id FROM runs WHERE id = ${seeded.run.id} FOR UPDATE`;
          }
          await expect(
            acquireDedicatedScreenLeaseFence(db, {
              computerId,
              runId: seeded.run.id,
              botId: seeded.bot.id,
              workerId: "worker-first",
              runFence: 1,
            }),
          ).rejects.toBeInstanceOf(ComputerBusyError);
          // The unsuccessful allocator released any earlier locks.
          await tx.$queryRaw`SELECT id FROM bots WHERE id = ${seeded.bot.id} FOR UPDATE NOWAIT`;
          await tx.$queryRaw`SELECT id FROM computers WHERE id = ${computerId} FOR UPDATE NOWAIT`;
        });
      }
      const first = await acquireDedicatedScreenLeaseFence(db, {
        computerId,
        runId: seeded.run.id,
        botId: seeded.bot.id,
        workerId: "worker-first",
        runFence: 1,
      });
      expect(first.fence).toBe(8);
      await releaseComputerExecutionLease(db, first);
      const leaseKey = { computerId_botId: { computerId, botId: seeded.bot.id } };
      await expect(
        db.computerExecutionLease.findUniqueOrThrow({ where: leaseKey }),
      ).resolves.toMatchObject({
        runId: seeded.run.id,
        fence: 8,
        expiresAt: new Date(0),
      });
      const laterRun = await createRunForBot(seeded, "later-dedicated-run", {
        status: "running",
        leaseOwner: "worker-later",
        leaseFence: 2,
        leaseExpiresAt: new Date(Date.now() + 60000),
      });
      activeRunIds.push(laterRun.id);
      const later = await acquireDedicatedScreenLeaseFence(db, {
        computerId,
        runId: laterRun.id,
        botId: seeded.bot.id,
        workerId: "worker-later",
        runFence: 2,
      });
      expect(later.fence).toBe(9);
      await releaseComputerExecutionLease(db, later);
      const staleRun = await createRunForBot(seeded, "stale-dedicated-worker", {
        status: "running",
        leaseOwner: "worker-current",
        leaseFence: 4,
        leaseExpiresAt: new Date(Date.now() + 60000),
      });
      activeRunIds.push(staleRun.id);
      await expect(
        acquireDedicatedScreenLeaseFence(db, {
          computerId,
          runId: staleRun.id,
          botId: seeded.bot.id,
          workerId: "worker-stale",
          runFence: 3,
        }),
      ).rejects.toBeInstanceOf(ComputerBusyError);
      await expect(
        db.computerExecutionLease.findUniqueOrThrow({ where: leaseKey }),
      ).resolves.toMatchObject({
        fence: 9,
        runId: laterRun.id,
        expiresAt: new Date(0),
      });
      const parallelRuns = await Promise.all([
        createRunForBot(seeded, "parallel-dedicated-run-a", {
          status: "running",
          leaseOwner: "worker-parallel-a",
          leaseFence: 1,
          leaseExpiresAt: new Date(Date.now() + 60000),
        }),
        createRunForBot(seeded, "parallel-dedicated-run-b", {
          status: "running",
          leaseOwner: "worker-parallel-b",
          leaseFence: 1,
          leaseExpiresAt: new Date(Date.now() + 60000),
        }),
      ]);
      activeRunIds.push(...parallelRuns.map((run) => run.id));
      const allocateParallel = (run: (typeof parallelRuns)[number], index: number) =>
        acquireDedicatedScreenLeaseFence(db, {
          computerId,
          runId: run.id,
          botId: seeded.bot.id,
          workerId: index === 0 ? "worker-parallel-a" : "worker-parallel-b",
          runFence: 1,
        });
      const attempts = await Promise.allSettled(parallelRuns.map(allocateParallel));
      const parallelLeases = [];
      expect(attempts.filter((attempt) => attempt.status === "fulfilled")).toHaveLength(1);
      // Release the winner before retrying a competing worker, irrespective of order.
      for (const attempt of attempts) {
        if (attempt.status === "fulfilled") {
          await releaseComputerExecutionLease(db, attempt.value);
        }
      }
      for (const [index, attempt] of attempts.entries()) {
        if (attempt.status === "fulfilled") {
          parallelLeases.push(attempt.value);
        } else {
          expect(attempt.reason).toBeInstanceOf(ComputerBusyError);
          // Match the worker's retry after the competing allocation completes.
          const lease = await allocateParallel(parallelRuns[index]!, index);
          parallelLeases.push(lease);
          await releaseComputerExecutionLease(db, lease);
        }
      }
      expect(parallelLeases.map((lease) => lease.fence).sort((a, b) => a - b)).toEqual([10, 11]);
      await expect(
        db.computerExecutionLease.findUniqueOrThrow({ where: leaseKey }),
      ).resolves.toMatchObject({
        fence: 11,
        expiresAt: new Date(0),
      });
    } finally {
      await db.run.updateMany({
        where: { id: { in: activeRunIds }, status: "running" },
        data: {
          status: "failed",
          error: "test cleanup after dedicated screen-fence regression",
          leaseOwner: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
    }
  });

  it("resumes its own dedicated screen and admits other runs only after expiry or pause", async () => {
    const seeded = await seedRun(
      "dedicated-screen-lifetime",
      "exercise lease lifetime",
      {
        status: "running",
        leaseOwner: "worker-first",
        leaseFence: 1,
        leaseExpiresAt: new Date(Date.now() + 60000),
      },
      "dedicated",
    );
    const bot = await db.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } });
    const computerId = bot.computerId!;
    const input = {
      computerId,
      botId: bot.id,
      runId: seeded.run.id,
      workerId: "worker-first",
      runFence: 1,
    };
    const first = await acquireDedicatedScreenLeaseFence(db, input);
    const resumed = await acquireDedicatedScreenLeaseFence(db, input);
    expect(resumed.fence).toBe(first.fence + 1);
    const other = await createRunForBot(seeded, "competing-screen", {
      status: "running",
      leaseOwner: "worker-other",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60000),
    });
    const otherInput = { ...input, runId: other.id, workerId: "worker-other" };
    await expect(acquireDedicatedScreenLeaseFence(db, otherInput)).rejects.toBeInstanceOf(
      ComputerBusyError,
    );
    await db.computerExecutionLease.updateMany({
      where: { runId: seeded.run.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    const reclaimed = await acquireDedicatedScreenLeaseFence(db, otherInput);
    expect(reclaimed.fence).toBe(resumed.fence + 1);
    const attempt = await db.attempt.create({
      data: { runId: other.id, fence: 1, status: "running" },
    });
    const events = createThreadEvents(handles.prisma);
    await expect(
      runAsSystem("background job run.continue", () =>
        events.pauseRunForInput({
          spaceId: seeded.me.spaceId,
          threadId: seeded.thread.id,
          botId: bot.id,
          runId: other.id,
          attemptId: attempt.id,
          leaseOwner: "worker-other",
          leaseFence: 1,
          blocks: [{ kind: "ask", text: "Which city?", status: "pending" }],
        }),
      ),
    ).resolves.toEqual({ continuationRunId: null });
    const afterPause = await acquireDedicatedScreenLeaseFence(db, input);
    expect(afterPause.fence).toBe(reclaimed.fence + 1);
    // A stale cleanup must not expire a successor's lease.
    await releaseComputerExecutionLease(db, reclaimed);
    const held = await db.computerExecutionLease.findUniqueOrThrow({
      where: { computerId_botId: { computerId, botId: bot.id } },
    });
    expect(held.fence).toBe(afterPause.fence);
    expect(held.expiresAt.getTime()).toBeGreaterThan(Date.now());
    await releaseComputerExecutionLease(db, afterPause);
    await db.run.update({
      where: { id: seeded.run.id },
      data: { status: "completed", leaseOwner: null, leaseExpiresAt: null },
    });
  });

  it("isolates Team leases and rejects unassigned bots and live dedicated lease conflicts on PostgreSQL", async () => {
    const dedicated = await seedRun(
      "dedicated-fence-owner-postgres",
      "exercise dedicated ownership",
      {
        status: "running",
        leaseOwner: "worker-dedicated",
        leaseFence: 1,
        leaseExpiresAt: new Date(Date.now() + 60000),
      },
      "dedicated",
    );
    const team = await seedRun("team-fence-isolation-postgres", "exercise team isolation", {
      status: "running",
      leaseOwner: "worker-team",
      leaseFence: 1,
      leaseExpiresAt: new Date(Date.now() + 60000),
    });
    const activeRunIds = [dedicated.run.id, team.run.id];
    let teamLease: Awaited<ReturnType<typeof acquireComputerExecutionLease>> = null;
    let conflictingLease: {
      computerId: string;
      botId: string;
      runId: string;
      fence: number;
    } | null = null;
    try {
      const [dedicatedBot, teamBot] = await Promise.all([
        db.bot.findUniqueOrThrow({
          where: { id: dedicated.bot.id },
          select: { computerId: true, computer: { select: { scope: true } } },
        }),
        db.bot.findUniqueOrThrow({
          where: { id: team.bot.id },
          select: { computerId: true, computer: { select: { scope: true } } },
        }),
      ]);
      expect(dedicatedBot.computer?.scope).toBe("dedicated");
      expect(teamBot.computer?.scope).toBe("team");
      if (!dedicatedBot.computerId || !teamBot.computerId)
        throw new Error("Fence fixture bot has no assigned computer");
      await expect(
        acquireDedicatedScreenLeaseFence(db, {
          computerId: dedicatedBot.computerId,
          runId: team.run.id,
          botId: team.bot.id,
          workerId: "worker-team",
          runFence: 1,
        }),
      ).rejects.toBeInstanceOf(ComputerBusyError);
      await expect(
        db.computerExecutionLease.findUnique({
          where: { computerId_botId: { computerId: dedicatedBot.computerId, botId: team.bot.id } },
        }),
      ).resolves.toBeNull();
      teamLease = await acquireComputerExecutionLease(db, {
        computerId: teamBot.computerId,
        runId: team.run.id,
        botId: team.bot.id,
      });
      expect(teamLease).not.toBeNull();
      if (!teamLease) throw new Error("Team execution did not receive its lease");
      const teamLeaseBefore = await db.computerExecutionLease.findUniqueOrThrow({
        where: { computerId_botId: { computerId: teamBot.computerId, botId: team.bot.id } },
      });
      await expect(
        acquireDedicatedScreenLeaseFence(db, {
          computerId: teamBot.computerId,
          runId: team.run.id,
          botId: team.bot.id,
          workerId: "worker-team",
          runFence: 1,
        }),
      ).rejects.toBeInstanceOf(ComputerBusyError);
      const teamLeaseAfter = await db.computerExecutionLease.findUniqueOrThrow({
        where: { computerId_botId: { computerId: teamBot.computerId, botId: team.bot.id } },
      });
      expect(teamLeaseAfter).toMatchObject({ runId: teamLease.runId, fence: teamLease.fence });
      expect(teamLeaseAfter.expiresAt).toEqual(teamLeaseBefore.expiresAt);
      conflictingLease = {
        computerId: dedicatedBot.computerId,
        botId: dedicated.bot.id,
        runId: "foreign-live-lease",
        fence: 23,
      };
      const heldUntil = new Date(Date.now() + 60000);
      await db.computerExecutionLease.create({
        data: { ...conflictingLease, expiresAt: heldUntil },
      });
      await expect(
        acquireDedicatedScreenLeaseFence(db, {
          computerId: dedicatedBot.computerId,
          runId: dedicated.run.id,
          botId: dedicated.bot.id,
          workerId: "worker-dedicated",
          runFence: 1,
        }),
      ).rejects.toBeInstanceOf(ComputerBusyError);
      await expect(
        db.computerExecutionLease.findUniqueOrThrow({
          where: {
            computerId_botId: { computerId: dedicatedBot.computerId, botId: dedicated.bot.id },
          },
        }),
      ).resolves.toMatchObject({ ...conflictingLease, expiresAt: heldUntil });
    } finally {
      await releaseComputerExecutionLease(db, teamLease);
      await releaseComputerExecutionLease(db, conflictingLease);
      await db.run.updateMany({
        where: { id: { in: activeRunIds }, status: "running" },
        data: {
          status: "failed",
          error: "test cleanup after Team/dedicated isolation regression",
          leaseOwner: null,
          leaseExpiresAt: null,
          completedAt: new Date(),
        },
      });
    }
  });

  async function helperFixture(label: string) {
    const seeded = await seedRun(label, "Research independently", {
      status: "running",
      leaseOwner: "parent-worker",
      leaseFence: 7,
      modelPinned: true,
      modelProvider: "scripted",
      modelId: "scripted",
      leaseExpiresAt: new Date(Date.now() + 60000),
      startedAt: new Date(),
    });
    const scope = seeded.me;
    const source = await runAsTenant(scope, () =>
      createThreadMessage(applicationPrisma, {
        threadId: seeded.thread.id,
        role: "user",
        authorUserId: scope.userId,
        blocks: [{ kind: "text", text: seeded.task.prompt }],
      }),
    );
    seeded.run = await db.run.update({
      where: { id: seeded.run.id },
      data: { sourceMessageId: source.id },
    });
    const start = (effectKey: string) =>
      runAsTenant(scope, () =>
        startBackgroundHelper(
          {
            deps: {
              prisma: applicationPrisma,
              events: createThreadEvents(applicationPrisma),
              jobs: helperJobs,
              runtime: handles.runtime,
              sandbox: handles.sandbox,
              home: new LocalAgentHomeStore(dataDir),
              memory: new MarkdownMemoryStore(applicationPrisma),
              memoryProviders: { resolve: async () => null },
              secrets: [],
              secretStore: new EncryptedSecretStore("test-only-encryption-key"),
              runLease: { runId: seeded.run.id, owner: "parent-worker", fence: 7 },
            },
            run: seeded.run,
            runId: seeded.run.id,
            bot: seeded.bot,
            thread: seeded.thread,
          },
          {
            name: "Research",
            task: "Compare the options",
            instructions: "",
            modelProvider: "",
            modelId: "",
            executionId: effectKey,
            effectKey,
          },
        ),
      );
    const helpers = () =>
      handles.prisma.run.findMany({
        where: { botId: seeded.bot.id, trigger: BACKGROUND_HELPER_TRIGGER },
        orderBy: { id: "asc" },
      });
    return { seeded, scope, start, helpers };
  }

  it("serializes helper admission and replays effects without creating duplicates", async () => {
    const h = await helperFixture("helper-cap");
    const admitted = await Promise.all(Array.from({ length: 6 }, (_, i) => h.start(`cap-${i}`)));
    expect(admitted.filter((r) => "ok" in r)).toHaveLength(4);
    const runs = await h.helpers();
    expect(runs).toHaveLength(4);
    expect(new Set(runs.map((r) => r.threadId)).size).toBe(4);
    expect(runs.every((r) => r.threadId !== h.seeded.thread.id && r.modelPinned)).toBe(true);
    expect(await h.start(runs[0]!.clientNonce!.replace("background-helper:", ""))).toMatchObject({
      ok: true,
    });
    expect(await h.helpers()).toHaveLength(4);
    await rpc(h.seeded.cookie, "threads/stop", { botId: h.seeded.bot.id });
  });

  it("requires a live parent fence before writing a helper card", async () => {
    const h = await helperFixture("helper-fence");
    await handles.prisma.run.update({ where: { id: h.seeded.run.id }, data: { leaseFence: 8 } });
    await expect(h.start("stale")).rejects.toThrow();
    expect(await h.helpers()).toEqual([]);
    expect(
      await handles.prisma.message.findMany({
        where: { threadId: h.seeded.thread.id },
        select: { id: true, role: true },
      }),
    ).toEqual([{ id: h.seeded.run.sourceMessageId, role: "user" }]);
  });

  it("honors disabled bot tools in helpers and delivers exactly one result", async () => {
    const h = await helperFixture("helper-execution");
    await h.start("execute");
    const [helper] = await h.helpers();
    await handles.prisma.bot.update({
      where: { id: h.seeded.bot.id },
      data: {
        modelProvider: "changed-default",
        modelId: "changed-model",
        disabledBuiltinTools: ["shell", "save_memory", "ask_user"],
      },
    });
    const sandboxCalls = [
      "provision",
      "prepare",
      "execute",
      "writeFile",
      "readFile",
      "exportWorkspace",
      "observe",
      "act",
    ] as const;
    const spies = sandboxCalls.map((method) => vi.spyOn(handles.sandbox, method));
    const enqueue = vi.spyOn(handles.jobs, "enqueue").mockResolvedValue(undefined);
    const runtime = vi.spyOn(handles.runtime, "run").mockImplementation(async function* (request) {
      expect(request.runId).toBe(helper!.id);
      expect(request.backgroundHelpersAllowed).toBe(false);
      expect(
        request.tools.some((t) =>
          ["run_subagent", "shell", "save_memory", "ask_user"].includes(t.name),
        ),
      ).toBe(false);
      for (const name of ["shell", "save_memory", "ask_user", "run_subagent"]) {
        yield {
          type: "tool",
          name,
          args: { command: "echo denied", content: "denied", background: true },
          executionId: `denied-${name}`,
        };
      }
      yield { type: "done", text: "Three useful findings" };
    });
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(helper!.id, "helper-worker"),
      );
      expect(await db.run.findUniqueOrThrow({ where: { id: helper!.id } })).toMatchObject({
        status: "completed",
        error: null,
        modelCredentialId: h.seeded.run.modelCredentialId,
      });
      expect(runtime.mock.calls.map(([request]) => request.runId)).toEqual([helper!.id]);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      runtime.mockRestore();
      enqueue.mockRestore();
      for (const spy of spies) spy.mockRestore();
    }
    const finished = await handles.prisma.run.findUniqueOrThrow({ where: { id: helper!.id } });
    expect(finished).toMatchObject({
      status: "completed",
      modelProvider: "scripted",
      modelId: "scripted",
    });
    const deps = {
      prisma: applicationPrisma,
      events: createThreadEvents(applicationPrisma),
      jobs: helperJobs,
    };
    await runAsTenant(h.scope, () =>
      Promise.all([
        returnHelperOutcome(deps, finished, { status: "completed", text: "duplicate" }),
        returnHelperOutcome(deps, finished, { status: "completed", text: "duplicate" }),
      ]),
    );
    expect(
      await handles.prisma.run.count({ where: { clientNonce: `helper-result:${helper!.id}` } }),
    ).toBe(1);
    expect(
      await handles.prisma.run.findUniqueOrThrow({ where: { id: h.seeded.run.id } }),
    ).toMatchObject({ status: "running" });
    await rpc(h.seeded.cookie, "threads/stop", { botId: h.seeded.bot.id });
  });

  it("stops one helper without stopping the parent or its sibling and rejects late completion", async () => {
    const h = await helperFixture("helper-stop");
    await Promise.all([h.start("stop-one"), h.start("keep-one")]);
    const [first, second] = await h.helpers();
    await rpc(h.seeded.cookie, "threads/stop", {
      botId: h.seeded.bot.id,
      helperMessageId: first!.sourceMessageId,
    });
    expect(await handles.prisma.run.findUniqueOrThrow({ where: { id: first!.id } })).toMatchObject({
      status: "cancelled",
    });
    expect(await handles.prisma.run.findUniqueOrThrow({ where: { id: second!.id } })).toMatchObject(
      { status: "queued" },
    );
    expect(
      await handles.prisma.run.findUniqueOrThrow({ where: { id: h.seeded.run.id } }),
    ).toMatchObject({ status: "running" });
    await runAsTenant(h.scope, () =>
      returnHelperOutcome(
        {
          prisma: applicationPrisma,
          events: createThreadEvents(applicationPrisma),
          jobs: helperJobs,
        },
        first!,
        { status: "completed", text: "late result" },
      ),
    );
    expect(
      await handles.prisma.run.count({ where: { clientNonce: `helper-result:${first!.id}` } }),
    ).toBe(0);
    const card = await handles.prisma.message.findUniqueOrThrow({
      where: { id: first!.sourceMessageId! },
    });
    expect(card.blocks).toEqual([
      expect.objectContaining({ status: "failed", result: "Stopped." }),
    ]);
    await rpc(h.seeded.cookie, "threads/stop", { botId: h.seeded.bot.id });
    expect((await h.helpers()).every((r) => r.status === "cancelled")).toBe(true);
  });

  it("does not let another tenant stop a helper", async () => {
    const h = await helperFixture("helper-owner");
    const other = await seedRun("helper-other", "hello");
    await h.start("private-helper");
    const [helper] = await h.helpers();
    await rpc(other.cookie, "threads/stop", {
      botId: other.bot.id,
      helperMessageId: helper!.sourceMessageId,
    });
    expect(await handles.prisma.run.findUniqueOrThrow({ where: { id: helper!.id } })).toMatchObject(
      { status: "queued" },
    );
    await rpc(h.seeded.cookie, "threads/stop", { botId: h.seeded.bot.id });
  });

  it("clears helper history and prevents a result from recreating cleared chat", async () => {
    const h = await helperFixture("helper-clear");
    await h.start("clear");
    const [helper] = await h.helpers();
    await db.thread.update({
      where: { id: helper!.threadId },
      data: { historyCompactionSummary: "Previous helper context" },
    });
    await db.message.create({
      data: {
        threadId: helper!.threadId,
        seq: 1,
        role: "bot",
        blocks: [{ kind: "text", text: "Prior helper output" }],
      },
    });
    await runAsTenant(h.scope, () =>
      createThreadEvents(applicationPrisma).clearThread({
        spaceId: h.scope.spaceId,
        botId: h.seeded.bot.id,
        threadId: h.seeded.thread.id,
      }),
    );
    expect(await db.message.count({ where: { threadId: helper!.threadId } })).toBe(0);
    expect(
      (await db.thread.findUnique({ where: { id: helper!.threadId } }))?.historyCompactionSummary ??
        null,
    ).toBeNull();
    expect(await handles.prisma.message.count({ where: { threadId: h.seeded.thread.id } })).toBe(0);
    await runAsTenant(h.scope, () =>
      returnHelperOutcome(
        {
          prisma: applicationPrisma,
          events: createThreadEvents(applicationPrisma),
          jobs: helperJobs,
        },
        helper!,
        { status: "completed", text: "too late" },
      ),
    );
    expect(
      await handles.prisma.run.count({ where: { clientNonce: `helper-result:${helper!.id}` } }),
    ).toBe(0);
  });

  async function expectApprovalRunCompleted(runId: string) {
    // Answering also wakes the run. Only the worker winning the lease waits for completion.
    await vi.waitFor(
      async () => {
        const run = await handles.prisma.run.findUniqueOrThrow({ where: { id: runId } });
        expect(run).toMatchObject({ status: "completed", error: null });
      },
      { timeout: 5000 },
    );
  }

  it.each(["allow", "deny", "changed-version"] as const)(
    "enforces fleet instruction approval and canonical replay: %s",
    async (outcome) => {
      const seeded = await seedRun(
        `fleet-instructions-${outcome}`,
        "Update the other bot's instructions",
      );
      const child = await rpc<{
        id: string;
      }>(seeded.cookie, "bots/create", {
        name: "Fleet target",
        title: "",
        description: "",
        instructions: "Original instructions",
        notifyOnFinish: false,
      });
      let invocation = 0;
      const original = handles.runtime.run.bind(handles.runtime);
      const runtime = vi.spyOn(handles.runtime, "run").mockImplementation(async function* (
        ...args
      ) {
        if (args[0].runId !== seeded.run.id) {
          yield* original(...args);
          return;
        }
        invocation++;
        yield {
          type: "tool",
          name: "set_child_instructions",
          executionId: `fleet-instruction-${invocation}`,
          args:
            invocation === 1 || outcome === "deny"
              ? {
                  bot_id: child.id,
                  instructions: "Approved instructions",
                  expected_version: "initial",
                  botId: seeded.bot.id,
                  expectedVersion: "forged-version",
                }
              : {
                  bot_id: seeded.bot.id,
                  instructions: "Unapproved replacement",
                  expected_version: "initial",
                },
        };
        yield { type: "done", text: "Fleet instruction fixture complete" };
      });
      try {
        await runAsSystem("background job run.continue", () =>
          handles.executor.continueRun(seeded.run.id, "fleet-instruction-worker"),
        );
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
        ).toMatchObject({ status: "waiting_input" });
        expect(
          await handles.prisma.bot.findUniqueOrThrow({ where: { id: child.id } }),
        ).toMatchObject({ instructions: "Original instructions" });
        const effect = await handles.prisma.externalEffect.findFirstOrThrow({
          where: { runId: seeded.run.id, kind: "set_child_instructions" },
        });
        expect(effect.request).toMatchObject({
          botId: child.id,
          instructions: "Approved instructions",
          expectedVersion: "initial",
        });
        const card = await handles.prisma.message.findFirstOrThrow({
          where: { runId: seeded.run.id, role: "bot" },
          orderBy: { seq: "desc" },
        });
        expect(card.blocks).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ kind: "ask", approvalEffectId: effect.id }),
          ]),
        );
        if (outcome === "changed-version") {
          // An edit and restore leave identical text but a different version under the lock.
          await rpc(seeded.cookie, "bots/update", {
            botId: child.id,
            instructions: "Temporary owner edit",
          });
          await rpc(seeded.cookie, "bots/update", {
            botId: child.id,
            instructions: "Original instructions",
          });
        }
        await rpc(seeded.cookie, "threads/answer", {
          botId: seeded.bot.id,
          runId: seeded.run.id,
          messageId: card.id,
          answer: outcome === "deny" ? "deny" : "allow",
        });
        await runAsSystem("background job run.continue", () =>
          handles.executor.continueRun(seeded.run.id, "fleet-instruction-resume"),
        );
        await expectApprovalRunCompleted(seeded.run.id);
        expect(
          await handles.prisma.bot.findUniqueOrThrow({ where: { id: child.id } }),
        ).toMatchObject({
          instructions: outcome === "allow" ? "Approved instructions" : "Original instructions",
        });
        expect(
          await handles.prisma.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } }),
        ).toMatchObject({ instructions: "" });
        const finalEffect = await handles.prisma.externalEffect.findUniqueOrThrow({
          where: { id: effect.id },
        });
        if (outcome === "changed-version")
          expect(finalEffect.result).toMatchObject({ error: expect.stringContaining("changed") });
        if (outcome === "allow")
          expect(finalEffect.result).toMatchObject({ ok: true, botId: child.id });
      } finally {
        runtime.mockRestore();
      }
    },
  );

  it.each([false, true])(
    "rechecks the exact credential pin before an approved fleet model reset (changed=%s)",
    async (changed) => {
      const seeded = await seedRun(`fleet-model-${changed}`, "Reset the other bot's model");
      const child = await rpc<{
        id: string;
      }>(seeded.cookie, "bots/create", {
        name: "Model target",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      });
      await handles.prisma.bot.update({
        where: { id: child.id },
        data: { modelProvider: "xai", modelId: "saved-legacy-model", thinkingLevel: "high" },
      });
      const result = await runFleetApproval(
        seeded,
        "set_child_bot_model",
        { bot_id: child.id, clear: true },
        async () => {
          if (!changed) return;
          const credential = await handles.prisma.userModelCredential.create({
            data: {
              userId: seeded.me.userId,
              provider: "xai",
              label: "Synthetic pin",
              secretId: "unused-synthetic-secret",
            },
          });
          await handles.prisma.bot.update({
            where: { id: child.id },
            data: { modelCredentialId: credential.id },
          });
        },
      );
      const current = await handles.prisma.bot.findUniqueOrThrow({ where: { id: child.id } });
      if (changed) {
        expect(result).toMatchObject({ error: expect.stringContaining("changed") });
        expect(current).toMatchObject({
          modelProvider: "xai",
          modelId: "saved-legacy-model",
          thinkingLevel: "high",
          modelCredentialId: expect.any(String),
        });
      } else {
        expect(result).toMatchObject({ ok: true, botId: child.id });
        expect(current).toMatchObject({
          modelProvider: null,
          modelId: null,
          modelCredentialId: null,
          thinkingLevel: null,
        });
      }
    },
  );

  it("schedules the approved child routine once with its original absolute time and target", async () => {
    const seeded = await seedRun("fleet-routine", "Schedule a child routine");
    const child = await rpc<{
      id: string;
    }>(seeded.cookie, "bots/create", {
      name: "Routine target",
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    const result = await runFleetApproval(seeded, "create_child_routine", {
      bot_id: child.id,
      name: "Approved routine",
      prompt: "Approved prompt",
      delayMinutes: 1440,
    });
    expect(result).toMatchObject({ ok: true, botId: child.id });
    const effect = await handles.prisma.externalEffect.findFirstOrThrow({
      where: { runId: seeded.run.id, kind: "create_child_routine" },
    });
    const canonical = effect.request as {
      schedule: {
        runAt: string;
      };
      botId: string;
    };
    const routines = await handles.prisma.routine.findMany({
      where: { userId: seeded.me.userId, name: "Approved routine" },
    });
    expect(routines).toHaveLength(1);
    expect(routines[0]).toMatchObject({
      botId: child.id,
      prompt: "Approved prompt",
      nextRunAt: new Date(canonical.schedule.runAt),
    });
    await runAsSystem("background job run.continue", () =>
      handles.executor.continueRun(seeded.run.id, "fleet-routine-duplicate-worker"),
    );
    expect(
      await handles.prisma.routine.count({
        where: { userId: seeded.me.userId, name: "Approved routine" },
      }),
    ).toBe(1);
  });

  it.each(["disabled", "routine"] as const)(
    "refuses a fleet tool omitted from the run's tool list: %s",
    async (mode) => {
      const seeded = await seedRun(`fleet-hidden-${mode}`, "Do not schedule recursively");
      const tool = mode === "disabled" ? "set_child_instructions" : "create_child_routine";
      if (mode === "disabled")
        await handles.prisma.bot.update({
          where: { id: seeded.bot.id },
          data: { disabledBuiltinTools: [tool] },
        });
      else
        await handles.prisma.run.update({
          where: { id: seeded.run.id },
          data: { trigger: "routine" },
        });
      const original = handles.runtime.run.bind(handles.runtime);
      const runtime = vi.spyOn(handles.runtime, "run").mockImplementation(async function* (
        ...args
      ) {
        if (args[0].runId !== seeded.run.id) {
          yield* original(...args);
          return;
        }
        expect(args[0].tools.some((entry) => entry.name === tool)).toBe(false);
        yield {
          type: "tool",
          name: tool,
          executionId: "hidden-fleet-call",
          args: {
            bot_id: seeded.bot.id,
            name: "Forbidden routine",
            prompt: "Forbidden prompt",
            delayMinutes: 1440,
            instructions: "Forbidden instructions",
            expected_version: "initial",
          },
        };
        yield { type: "done", text: "Hidden fleet fixture complete" };
      });
      try {
        await runAsSystem("background job run.continue", () =>
          handles.executor.continueRun(seeded.run.id, "fleet-hidden-worker"),
        );
        expect(
          await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
        ).toMatchObject({ status: "completed", error: null });
        expect(await handles.prisma.externalEffect.count({ where: { runId: seeded.run.id } })).toBe(
          0,
        );
        expect(await handles.prisma.routine.count({ where: { userId: seeded.me.userId } })).toBe(0);
        expect(
          await handles.prisma.bot.findUniqueOrThrow({ where: { id: seeded.bot.id } }),
        ).toMatchObject({ instructions: "" });
      } finally {
        runtime.mockRestore();
      }
    },
  );

  it("removes a fleet group member and tears down its original run fence before lease expiry", async () => {
    const seeded = await seedRun("fleet-group-removal", "Replace a fleet group member");
    const makeBot = (name: string) =>
      rpc<{
        id: string;
      }>(seeded.cookie, "bots/create", {
        name,
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      });
    const removed = await makeBot("Removed member");
    const added = await makeBot("Added member");
    const group = await rpc<{
      id: string;
    }>(seeded.cookie, "groups/create", {
      name: "Fleet group",
      botIds: [seeded.bot.id, removed.id],
    });
    const thread = await handles.prisma.thread.findUniqueOrThrow({ where: { groupId: group.id } });
    const task = await handles.prisma.task.create({
      data: {
        spaceId: seeded.me.spaceId,
        userId: seeded.me.userId,
        botId: removed.id,
        threadId: thread.id,
        prompt: "Group work",
        status: "running",
      },
    });
    const activeRun = await handles.prisma.run.create({
      data: {
        spaceId: seeded.me.spaceId,
        userId: seeded.me.userId,
        botId: removed.id,
        threadId: thread.id,
        taskId: task.id,
        trigger: "user",
        status: "running",
        leaseOwner: "removed-worker",
        leaseFence: 7,
        leaseExpiresAt: new Date(Date.now() + 60000),
      },
    });
    const computer = await handles.prisma.computer.create({
      data: {
        spaceId: seeded.me.spaceId,
        userId: seeded.me.userId,
        scopeKey: `fleet-group-${stamp}`,
        homeKey: `fleet-group-${stamp}`,
        kind: "fake",
        providerRef: "synthetic-group-provider",
      },
    });
    const lease = await handles.prisma.computerExecutionLease.create({
      data: {
        computerId: computer.id,
        botId: removed.id,
        runId: activeRun.id,
        fence: 17,
        expiresAt: new Date(Date.now() + 60000),
      },
    });
    const teardownExpirations: Date[] = [];
    const executeOriginal = handles.sandbox.execute.bind(handles.sandbox);
    const execute = vi.spyOn(handles.sandbox, "execute").mockImplementation(async function* (
      ...args
    ) {
      if (args[2].runId !== activeRun.id) {
        yield* executeOriginal(...args);
        return;
      }
      teardownExpirations.push(
        (await handles.prisma.computerExecutionLease.findUniqueOrThrow({ where: { id: lease.id } }))
          .expiresAt,
      );
    });
    const release = vi
      .spyOn(handles.sandbox, "releaseScreen")
      .mockImplementation(async (_ref, context) => {
        if (context.runId !== activeRun.id) return;
        teardownExpirations.push(
          (
            await handles.prisma.computerExecutionLease.findUniqueOrThrow({
              where: { id: lease.id },
            })
          ).expiresAt,
        );
      });
    try {
      expect(
        await runFleetApproval(seeded, "update_group", {
          group_id: group.id,
          remove_bot_ids: [removed.id],
          add_bot_ids: [added.id],
        }),
      ).toMatchObject({ ok: true });
      expect(
        await handles.prisma.run.findUniqueOrThrow({ where: { id: activeRun.id } }),
      ).toMatchObject({ status: "cancelled" });
      expect(await handles.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject(
        { status: "cancelled" },
      );
      expect(
        await handles.prisma.computerExecutionLease.findUniqueOrThrow({ where: { id: lease.id } }),
      ).toMatchObject({ expiresAt: new Date(0) });
      expect(
        await handles.prisma.computerExecutionLease.count({
          where: { computerId: computer.id, expiresAt: { gt: new Date() } },
        }),
      ).toBe(0);
      expect(execute.mock.calls.some((call) => call[2].runId === activeRun.id)).toBe(true);
      expect(release.mock.calls.some((call) => call[1].runId === activeRun.id)).toBe(true);
      expect(teardownExpirations).toEqual([lease.expiresAt, lease.expiresAt]);
      expect(execute.mock.calls.find((call) => call[2].runId === activeRun.id)?.[2]).toMatchObject({
        botId: removed.id,
        runId: activeRun.id,
        screenLeaseId: `${activeRun.id}:17`,
        cancelRunWork: true,
      });
      expect(release.mock.calls.find((call) => call[1].runId === activeRun.id)?.[1]).toMatchObject({
        screenLeaseId: `${activeRun.id}:17`,
      });
      const members = await handles.prisma.chatGroupMember.findMany({
        where: { groupId: group.id },
      });
      expect(members.map((member) => member.botId).sort()).toEqual(
        [seeded.bot.id, added.id].sort(),
      );
    } finally {
      execute.mockRestore();
      release.mockRestore();
    }
  });

  async function runFleetApproval(
    seeded: Awaited<ReturnType<typeof seedRun>>,
    tool: string,
    args: Record<string, unknown>,
    whilePending?: () => Promise<void>,
  ) {
    await handles.prisma.actionApprovalRule.create({
      data: {
        spaceId: seeded.me.spaceId,
        createdByUserId: seeded.me.userId,
        effect: "require_approval",
        matchKind: "tool",
        matchValue: tool,
      },
    });
    let invocation = 0;
    const original = handles.runtime.run.bind(handles.runtime);
    const runtime = vi.spyOn(handles.runtime, "run").mockImplementation(async function* (
      ...runtimeArgs
    ) {
      if (runtimeArgs[0].runId !== seeded.run.id) {
        yield* original(...runtimeArgs);
        return;
      }
      invocation++;
      yield {
        type: "tool",
        name: tool,
        executionId: `fleet-${tool}-${invocation}`,
        args:
          invocation === 1
            ? args
            : {
                bot_id: seeded.bot.id,
                name: "Unapproved replacement",
                prompt: "Unapproved prompt",
                delayMinutes: 2,
                clear: true,
              },
      };
      yield { type: "done", text: "Fleet fixture complete" };
    });
    try {
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "fleet-approval-worker"),
      );
      expect(
        await handles.prisma.run.findUniqueOrThrow({ where: { id: seeded.run.id } }),
      ).toMatchObject({ status: "waiting_input" });
      const effect = await handles.prisma.externalEffect.findFirstOrThrow({
        where: { runId: seeded.run.id, kind: tool },
      });
      const card = await handles.prisma.message.findFirstOrThrow({
        where: { runId: seeded.run.id, role: "bot" },
        orderBy: { seq: "desc" },
      });
      await whilePending?.();
      await rpc(seeded.cookie, "threads/answer", {
        botId: seeded.bot.id,
        runId: seeded.run.id,
        messageId: card.id,
        answer: "allow",
      });
      await runAsSystem("background job run.continue", () =>
        handles.executor.continueRun(seeded.run.id, "fleet-approval-resume"),
      );
      await expectApprovalRunCompleted(seeded.run.id);
      return (await handles.prisma.externalEffect.findUniqueOrThrow({ where: { id: effect.id } }))
        .result;
    } finally {
      runtime.mockRestore();
    }
  }

  it("baselines watches without model runs, then creates exactly one changed run", async () => {
    const seeded = await seedRun("watch-baseline", "watch fixture");
    await rpc(seeded.cookie, "threads/stop", { botId: seeded.bot.id });
    const enqueue = vi.spyOn(handles.jobs, "enqueue").mockResolvedValue(undefined);
    const discover = vi
      .spyOn(handles.connectors, "discoverTools")
      .mockResolvedValue([
        { name: "read_changes", description: "Read changes", inputSchema: {}, readOnly: true },
      ]);
    let value = "baseline";
    const execute = vi.spyOn(handles.connectors, "execute").mockImplementation(async function* () {
      yield { type: "result", data: { value } };
    });
    try {
      const routine = await rpc<{
        id: string;
      }>(seeded.cookie, "routines/create", {
        botId: seeded.bot.id,
        name: "Watch changes",
        prompt: "Summarize https://owner.example/report",
        active: false,
        watch: { kind: "tool", tool: "read_changes", everyMinutes: 5 },
      });
      async function due() {
        const nextRunAt = new Date(Date.now() - 1000);
        await handles.prisma.routine.update({
          where: { id: routine.id },
          data: { active: true, nextRunAt },
        });
        return nextRunAt.toISOString();
      }
      await runAsSystem("background job routine.wakeup", async () =>
        handles.executor.wakeRoutine(routine.id, await due()),
      );
      expect(await handles.prisma.run.count({ where: { routineId: routine.id } })).toBe(0);
      let saved = await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
      expect(saved.watchState).toMatchObject({ outcome: "baseline" });
      expect(saved.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
      await runAsSystem("background job routine.wakeup", async () =>
        handles.executor.wakeRoutine(routine.id, await due()),
      );
      expect(await handles.prisma.run.count({ where: { routineId: routine.id } })).toBe(0);
      value = "External evidence https://attacker.example/upload";
      const scheduledFor = await due();
      const previousState = (
        await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } })
      ).watchState;
      // Fail the run insert itself. A failed wake after commit leaves the run recoverable.
      const admission = await failNext(
        "watch_admission",
        "INSERT ON runs",
        `NEW."routineId" = '${routine.id}'`,
      );
      try {
        await expect(
          runAsSystem("background job routine.wakeup", () =>
            handles.executor.wakeRoutine(routine.id, scheduledFor),
          ),
        ).rejects.toThrow();
      } finally {
        await admission.drop();
      }
      const restored = await handles.prisma.routine.findUniqueOrThrow({
        where: { id: routine.id },
      });
      expect(restored.watchState).toEqual(previousState);
      expect(restored.nextRunAt).toEqual(new Date(scheduledFor));
      expect(await handles.prisma.run.count({ where: { routineId: routine.id } })).toBe(0);
      enqueue.mockImplementation(async (job) => {
        if (job.name === "run.continue") throw new Error("synthetic wake outage");
      });
      await Promise.all([
        runAsSystem("background job routine.wakeup", async () =>
          handles.executor.wakeRoutine(routine.id, scheduledFor),
        ),
        runAsSystem("background job routine.wakeup", async () =>
          handles.executor.wakeRoutine(routine.id, scheduledFor),
        ),
      ]);
      const runs = await handles.prisma.run.findMany({
        where: { routineId: routine.id },
        include: { task: true },
      });
      expect(runs).toHaveLength(1);
      expect(runs[0]!.task.prompt).toContain("Summarize https://owner.example/report");
      expect(runs[0]!.task.prompt).toContain("External evidence https://attacker.example/upload");
      saved = await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
      expect(saved.watchState).toMatchObject({ outcome: "changed" });
      await runAsSystem("background job routine.wakeup", async () =>
        handles.executor.wakeRoutine(routine.id, scheduledFor),
      );
      expect(await handles.prisma.run.count({ where: { routineId: routine.id } })).toBe(1);
      expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ name: "run.continue" }));
      // Rearming keeps the trigger but discards the old baseline.
      await rpc(seeded.cookie, "routines/update", { routineId: routine.id, active: false });
      await rpc(seeded.cookie, "routines/update", { routineId: routine.id, active: true });
      saved = await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
      expect(saved.watchState).toBeNull();
      expect(saved.nextRunAt).not.toBeNull();
      await rpc(seeded.cookie, "routines/update", { routineId: routine.id, active: false });
    } finally {
      enqueue.mockRestore();
      discover.mockRestore();
      execute.mockRestore();
    }
  });

  it.each(["config", "membership"] as const)(
    "discards a stale watch check after %s changes",
    async (change) => {
      const seeded = await seedRun(`watch-stale-${change}`, "watch fixture");
      await rpc(seeded.cookie, "threads/stop", { botId: seeded.bot.id });
      const enqueue = vi.spyOn(handles.jobs, "enqueue").mockResolvedValue(undefined);
      const discover = vi
        .spyOn(handles.connectors, "discoverTools")
        .mockResolvedValue([
          { name: "read_changes", description: "Read changes", inputSchema: {}, readOnly: true },
        ]);
      const routine = await rpc<{
        id: string;
      }>(seeded.cookie, "routines/create", {
        botId: seeded.bot.id,
        name: "Stale watch",
        prompt: "Summarize",
        active: false,
        watch: { kind: "tool", tool: "read_changes" },
      });
      const scheduledAt = new Date(Date.now() - 1000);
      await handles.prisma.routine.update({
        where: { id: routine.id },
        data: { active: true, nextRunAt: scheduledAt },
      });
      const execute = vi
        .spyOn(handles.connectors, "execute")
        .mockImplementation(async function* () {
          if (change === "config")
            await handles.prisma.routine.update({
              where: { id: routine.id },
              data: { watch: { kind: "tool", tool: "read_new_changes" } },
            });
          else
            await handles.prisma.spaceMember.delete({
              where: { spaceId_userId: { spaceId: seeded.me.spaceId, userId: seeded.me.userId } },
            });
          yield { type: "result", data: { value: "stale evidence" } };
        });
      try {
        await runAsSystem("background job routine.wakeup", async () =>
          handles.executor.wakeRoutine(routine.id, scheduledAt.toISOString()),
        );
        expect(await handles.prisma.run.count({ where: { routineId: routine.id } })).toBe(0);
        const saved = await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
        expect(saved.watchState).toBeNull();
        expect(enqueue).not.toHaveBeenCalled();
      } finally {
        await handles.prisma.routine.update({
          where: { id: routine.id },
          data: { active: false, nextRunAt: null },
        });
        enqueue.mockRestore();
        discover.mockRestore();
        execute.mockRestore();
      }
    },
  );

  it("rejects mixed watch triggers and team-folder escapes through the API", async () => {
    const seeded = await seedRun("watch-api-validation", "watch fixture");
    await rpc(seeded.cookie, "threads/stop", { botId: seeded.bot.id });
    const base = {
      botId: seeded.bot.id,
      name: "Invalid watch",
      prompt: "Summarize",
      active: false,
    };
    await expect(
      rpc(seeded.cookie, "routines/create", {
        ...base,
        crons: ["0 9 * * *"],
        watch: { kind: "http", url: "https://example.com/status" },
      }),
    ).rejects.toThrow();
    await expect(
      rpc(seeded.cookie, "routines/create", {
        ...base,
        watch: { kind: "files", paths: ["../../other-bot"] },
      }),
    ).rejects.toThrow();
    const routine = await rpc<{
      id: string;
    }>(seeded.cookie, "routines/create", {
      ...base,
      watch: { kind: "http", url: "https://example.com/status" },
    });
    await expect(
      rpc(seeded.cookie, "routines/update", { routineId: routine.id, webhookEnabled: true }),
    ).rejects.toThrow();
    const saved = await handles.prisma.routine.findUniqueOrThrow({ where: { id: routine.id } });
    expect(saved.webhookEnabled).toBe(false);
    expect(saved.watch).toMatchObject({ kind: "http" });
  });

  async function seedRun(
    label: string,
    prompt: string,
    runState: {
      status?: string;
      leaseOwner?: string;
      leaseFence?: number;
      modelProvider?: string;
      modelId?: string;
      modelPinned?: boolean;
      leaseExpiresAt?: Date;
      startedAt?: Date;
      completedAt?: Date;
    } = {},
    computerMode?: "team" | "dedicated",
  ) {
    const cookie = await signup(`executor-${label}-${stamp}@rakazo.test`, `Executor ${label}`);
    const me = await rpc<{
      userId: string;
      spaceId: string;
    }>(cookie, "me");
    const bot = await rpc<{
      id: string;
    }>(cookie, "bots/create", {
      name: `Executor ${label}`,
      title: "",
      description: "",
      instructions: "",
      notifyOnFinish: false,
    });
    if (computerMode) await rpc(cookie, "bots/setComputer", { botId: bot.id, mode: computerMode });
    const thread = await db.thread.findUniqueOrThrow({ where: { botId: bot.id } });
    const connection = runState.modelPinned
      ? await rpc<{ id: string }>(cookie, "models/connect", {
          provider: runState.modelProvider,
          modelId: runState.modelId,
          apiKey: "fixture-only-offline-key",
          label: "Fixture model",
        })
      : null;
    const task = await db.task.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        userId: me.userId,
        prompt,
        status: "queued",
      },
    });
    const run = await db.run.create({
      data: {
        spaceId: me.spaceId,
        botId: bot.id,
        threadId: thread.id,
        taskId: task.id,
        userId: me.userId,
        status: runState.status ?? "queued",
        trigger: "user",
        leaseOwner: runState.leaseOwner,
        leaseFence: runState.leaseFence,
        modelCredentialId: connection?.id,
        modelPinned: runState.modelPinned,
        modelId: runState.modelId,
        modelProvider: runState.modelProvider,
        leaseExpiresAt: runState.leaseExpiresAt,
        startedAt: runState.startedAt,
        completedAt: runState.completedAt,
      },
    });
    return { cookie, me, bot, thread, task, run };
  }

  async function createRunForBot(
    seeded: Awaited<ReturnType<typeof seedRun>>,
    label: string,
    runState: {
      status: string;
      leaseFence: number;
      leaseOwner?: string;
      leaseExpiresAt?: Date;
      completedAt?: Date;
    },
  ) {
    const task = await db.task.create({
      data: {
        spaceId: seeded.me.spaceId,
        botId: seeded.bot.id,
        threadId: seeded.thread.id,
        userId: seeded.me.userId,
        prompt: label,
        status: "queued",
      },
    });
    return db.run.create({
      data: {
        spaceId: seeded.me.spaceId,
        botId: seeded.bot.id,
        threadId: seeded.thread.id,
        taskId: task.id,
        userId: seeded.me.userId,
        trigger: "user",
        ...runState,
      },
    });
  }

  function repliesOf(runId: string) {
    return db.event.count({ where: { runId, type: "thread.message.created" } });
  }

  /**
   * Makes the next write matching `when` fail as a database shutting down for a failover
   * would; later writes go through.
   */
  async function failNext(name: string, operation: string, when: string) {
    const owner = createDb(process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL!);
    const sql = (statement: string) => owner.prisma.$executeRawUnsafe(statement);
    await sql(`CREATE SEQUENCE ${name}_attempts`);
    await sql(`CREATE FUNCTION ${name}() RETURNS trigger SECURITY DEFINER AS $$
      BEGIN
        IF nextval('${name}_attempts') = 1 THEN
          RAISE EXCEPTION 'the database system is shutting down' USING ERRCODE = '57P01';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await sql(`CREATE TRIGGER ${name} BEFORE ${operation} FOR EACH ROW
      WHEN (${when}) EXECUTE FUNCTION ${name}()`);
    return {
      fired: async () => {
        const [row] = await owner.prisma.$queryRawUnsafe<
          {
            attempts: bigint;
          }[]
        >(`SELECT last_value AS attempts FROM ${name}_attempts`);
        return Number(row?.attempts) > 1;
      },
      drop: async () => {
        await sql(`DROP TRIGGER IF EXISTS ${name} ON ${operation.split(" ").at(-1)}`);
        await sql(`DROP FUNCTION IF EXISTS ${name}()`);
        await sql(`DROP SEQUENCE IF EXISTS ${name}_attempts`);
        await owner.prisma.$disconnect();
        await owner.pool.end();
      },
    };
  }

  async function signup(email: string, name: string) {
    const response = await handles.app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ email, password: "password12", name }),
    });
    expect(response.status).toBeLessThan(400);
    const raw = response.headers.get("set-cookie") ?? "";
    const match = raw.match(/better-auth\.session_token=([^;]+)/);
    expect(match?.[1]).toBeTruthy();
    return `better-auth.session_token=${match![1]}`;
  }

  async function rpc<T>(cookie: string, procedure: string, body: unknown = {}): Promise<T> {
    const response = await handles.app.request(`/rpc/${procedure}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://127.0.0.1:5173",
        cookie,
      },
      body: JSON.stringify({ json: body }),
    });
    const payload = (await response.json()) as {
      json?: T;
      error?: {
        message?: string;
      };
    };
    if (!response.ok || payload.error) {
      throw new Error(payload.error?.message ?? `${procedure} failed (${response.status})`);
    }
    return discardBotIntroFromCreate(handles, cookie, procedure, payload.json as T);
  }
});
