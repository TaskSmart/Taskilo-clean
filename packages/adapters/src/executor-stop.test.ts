import type { AdapterContext, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { databaseOutage } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as ComputerLifecycleModule from "./computers/computer-lifecycle.js";
import { createRunExecutor } from "./runs/executor/executor.js";

vi.mock("./computers/computer-lifecycle.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ComputerLifecycleModule>()),
  acquireComputerExecutionLease: async () => null,
  waitForRunComputerLease: async () => ({ computerId: "computer-1", fence: 1 }),
  provisionComputer: async () => ({ id: "computer-1", kind: "desktop" }),
}));

vi.mock("./messaging/bot-messages.js", () => ({
  loadBotMessageContext: async () => ({
    fromBotId: "caller",
    fromBotName: "Caller",
    text: "FYI",
    intent: "fyi",
    hop: 1,
    repliesToRequest: false,
  }),
  returnBotMessageOutcome: vi.fn(async () => undefined),
}));

function fixture(runtime: AgentRuntime["run"], shutdownSignal?: AbortSignal) {
  const run = {
    id: "run-1",
    botId: "bot-1",
    threadId: "thread-1",
    taskId: "task-1",
    spaceId: "space-1",
    userId: "user-1",
    status: "queued",
    trigger: "user",
    leaseOwner: null as string | null,
    leaseExpiresAt: null as Date | null,
    checkpoint: null,
    turnCheckpoint: null as string | null,
    wakeAt: null as Date | null,
    sourceMessageId: "source-1",
    leaseFence: 0,
  };
  const runtimeRun = vi.fn(runtime);
  const prisma = {
    spaceMember: { findUnique: vi.fn(async () => ({ id: "member" })) },
    user: { findUnique: vi.fn(async () => ({ deactivatedAt: null })) },
    run: {
      findUnique: vi.fn(async () => run),
      findUniqueOrThrow: vi.fn(async () => run),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          if (typeof where.status === "string" && where.status !== run.status) return { count: 0 };
          if (where.leaseOwner && where.leaseOwner !== run.leaseOwner) return { count: 0 };
          if (where.leaseFence !== undefined && where.leaseFence !== run.leaseFence)
            return { count: 0 };
          Object.assign(run, data);
          return { count: 1 };
        },
      ),
    },
    bot: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.botId,
        name: "Assistant",
        title: "Assistant",
        description: "Test assistant",
        modelProvider: null,
        modelId: null,
        thinkingLevel: null,
        computerId: "computer-1",
        computerSwitching: false,
        memoryScope: null,
        computer: { id: "computer-1", scope: "dedicated" },
      })),
      findMany: vi.fn(async () => []),
    },
    attempt: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "attempt-1" })),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    thread: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.threadId,
        groupId: null,
        historyCompactionSummary: null,
        historyCompactedUpToSeq: null,
        nextMessageSeq: 3,
      })),
    },
    message: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
    },
    task: {
      findUniqueOrThrow: vi.fn(async () => ({
        id: run.taskId,
        prompt: "Look again",
      })),
    },
    computer: {
      findUnique: vi.fn(async () => ({ controlHolder: "none", controlRunId: null })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    chatGroup: { findMany: vi.fn(async () => []) },
    connection: { findMany: vi.fn(async () => []) },
    spaceModelRoleChoice: { findMany: vi.fn(async () => []) },
    userModelRoleChoice: { findMany: vi.fn(async () => []) },
    userModelPreference: {
      findFirst: vi.fn<(...args: unknown[]) => Promise<Record<string, unknown> | null>>(
        async () => null,
      ),
    },
    secret: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    userModelCredential: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    spaceBackupModel: { findMany: vi.fn(async () => []) },
    deploymentSettings: {
      findUnique: vi.fn(async () => ({
        defaultModelProvider: "scripted",
        defaultModelId: "scripted",
      })),
    },
    taughtSkill: { findMany: vi.fn(async () => []) },
    agentSecret: { findMany: vi.fn(async () => []) },
    spaceSettingOverride: { findUnique: async () => ({ setting: "credentials" }) },
    vaultCredential: { findMany: vi.fn(async () => []) },
    agentSkill: { findMany: vi.fn(async () => []) },
    scratchpadItem: { count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
    externalEffect: { findMany: vi.fn(async () => []) },
    computerExecutionLease: {
      updateManyAndReturn: vi.fn(async () => [{ fence: 1 }]),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    space: { findUnique: vi.fn(async () => ({ deletingAt: null })) },
    $rowSecurityBypassKey: () => "test-only",
    $queryRaw: vi.fn(async () => [{ id: "row-1", scope: "dedicated" }]),
    $transaction: vi.fn(
      async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(prisma),
    ),
  };
  const finalizeRun = vi.fn(async () => ({ continuationRunId: null }));
  const enqueue = vi.fn(async () => undefined);
  const executor = createRunExecutor({
    prisma,
    shutdownSignal,
    runtime: {
      describe: () => ({ capabilities: { scripted: true } }),
      run: runtimeRun,
    },
    sandbox: {
      describe: () => ({ capabilities: { graphical: false } }),
      writeFile: vi.fn(async () => undefined),
      async *exportWorkspace() {
        yield* [];
      },
    },
    home: { commit: vi.fn(async () => "fixture-revision") },
    memory: { read: async () => ({ documents: [] }) },
    memoryProviders: { resolve: async () => null },
    events: { append: vi.fn(async () => undefined), finalizeRun },
    jobs: { enqueue },
    secrets: [],
  } as unknown as Parameters<typeof createRunExecutor>[0]);

  return { run, executor, prisma, finalizeRun, enqueue, runtimeRun };
}

function quietCall(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

afterEach(() => {
  vi.useRealTimers();
  databaseOutage.succeeded();
});

describe("quiet runs and process shutdown", () => {
  it.each([
    ["cancelled", false],
    ["cancelled", true],
    ["reclaimed", false],
    ["reclaimed", true],
    ["database-error", false],
  ] as const)(
    "aborts a quiet runtime on %s within a second (throws: %s)",
    async (change, throws) => {
      vi.useFakeTimers();
      let entered!: () => void;
      const startedDeferred = deferred<void>();
      entered = startedDeferred.resolve;
      const started = startedDeferred.promise;
      let signal!: AbortSignal;
      const f = fixture(async function* (_request: AgentRunRequest, context: AdapterContext) {
        signal = context.signal;
        entered();
        await quietCall(signal);
        if (throws) throw new DOMException("Aborted", "AbortError");
        yield { type: "text", text: "late reply" };
        yield { type: "done", text: "late reply" };
      });
      const active = f.executor.continueRun(f.run.id, "worker-1");
      await started;
      if (change === "cancelled") f.run.status = "cancelled";
      if (change === "reclaimed") f.run.leaseOwner = "worker-2";
      if (change === "database-error")
        f.prisma.run.findUnique.mockRejectedValueOnce(new Error("database unavailable"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(signal.aborted).toBe(true);
      await active;
      expect(f.finalizeRun).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each([false, true])(
    "requeues shutdown-interrupted work (runtime throws: %s)",
    async (throws) => {
      const shutdown = new AbortController();
      let entered!: () => void;
      const startedDeferred = deferred<void>();
      entered = startedDeferred.resolve;
      const started = startedDeferred.promise;
      const f = fixture(async function* (_request: AgentRunRequest, context: AdapterContext) {
        entered();
        await quietCall(context.signal);
        if (throws) throw new DOMException("Aborted", "AbortError");
        yield { type: "done", text: "late reply" };
      }, shutdown.signal);
      const active = f.executor.continueRun(f.run.id, "worker-1");
      await started;
      shutdown.abort();
      await active;
      expect(f.finalizeRun).not.toHaveBeenCalled();
      expect(f.run.status).toBe("queued");
      expect(f.run.leaseOwner).toBeNull();
      expect(f.enqueue).toHaveBeenCalledWith(expect.objectContaining({ name: "run.continue" }));
      expect(f.prisma.attempt.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: "interrupted" }) }),
      );
    },
  );

  it.each(["cancelled", "reclaimed"])("does not revive %s work during shutdown", async (change) => {
    const shutdown = new AbortController();
    let entered!: () => void;
    const startedDeferred = deferred<void>();
    entered = startedDeferred.resolve;
    const started = startedDeferred.promise;
    const f = fixture(async function* (_request: AgentRunRequest, context: AdapterContext) {
      entered();
      await quietCall(context.signal);
      yield { type: "done", text: "" };
    }, shutdown.signal);
    const active = f.executor.continueRun(f.run.id, "worker-1");
    await started;
    if (change === "cancelled") f.run.status = "cancelled";
    else f.run.leaseOwner = "worker-2";
    shutdown.abort();
    await active;
    expect(f.run.status).toBe(change === "cancelled" ? "cancelled" : "running");
    expect(f.enqueue).not.toHaveBeenCalledWith(expect.objectContaining({ name: "run.continue" }));
    expect(f.finalizeRun).not.toHaveBeenCalled();
  });

  it("does not claim work after shutdown begins", async () => {
    const shutdown = new AbortController();
    shutdown.abort();
    const f = fixture(async function* () {
      yield { type: "done", text: "" };
    }, shutdown.signal);
    await f.executor.continueRun(f.run.id, "worker-1");
    expect(f.prisma.run.findUnique).not.toHaveBeenCalled();
    expect(f.runtimeRun).not.toHaveBeenCalled();
  });
});

const unavailableDatabase = () =>
  Object.assign(new Error("database failover fixture"), { code: "57P01" });

describe("database failover during a run", () => {
  it("tolerates a short polling outage and still observes Stop after recovery", async () => {
    vi.useFakeTimers();
    let entered!: () => void;
    const startedDeferred = deferred<void>();
    entered = startedDeferred.resolve;
    const started = startedDeferred.promise;
    let signal!: AbortSignal;
    const f = fixture(async function* (_request: AgentRunRequest, context: AdapterContext) {
      signal = context.signal;
      entered();
      await quietCall(signal);
      yield* [];
    });
    const active = f.executor.continueRun(f.run.id, "worker-1");
    await started;
    f.prisma.run.findUnique.mockRejectedValueOnce(unavailableDatabase());
    await vi.advanceTimersByTimeAsync(1_000);
    expect(signal.aborted).toBe(false);
    f.run.status = "cancelled";
    await vi.advanceTimersByTimeAsync(1_000);
    await active;
    expect(signal.aborted).toBe(true);
    expect(f.finalizeRun).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([0, 60_000])(
    "stops before the last known leases expire after %s ms of setup delay",
    async (setupDelay) => {
      vi.useFakeTimers();
      let entered!: () => void;
      const startedDeferred = deferred<void>();
      entered = startedDeferred.resolve;
      const started = startedDeferred.promise;
      let signal!: AbortSignal;
      const f = fixture(async function* (_request: AgentRunRequest, context: AdapterContext) {
        signal = context.signal;
        entered();
        await quietCall(signal);
        yield* [];
      });
      f.prisma.attempt.create.mockImplementationOnce(async () => {
        if (setupDelay) await new Promise((resolve) => setTimeout(resolve, setupDelay));
        return { id: "attempt-1" };
      });
      const active = f.executor.continueRun(f.run.id, "worker-1");
      await vi.advanceTimersByTimeAsync(setupDelay);
      await started;
      f.prisma.run.findUnique.mockRejectedValue(unavailableDatabase());
      f.prisma.run.updateMany.mockRejectedValue(unavailableDatabase());
      await vi.advanceTimersByTimeAsync(239_000 - setupDelay);
      expect(signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      await active;
      expect(signal.aborted).toBe(true);
      expect(f.finalizeRun).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("requeues an interrupted turn without failing it or clearing its private checkpoint", async () => {
    const f = fixture(async function* () {
      f.run.turnCheckpoint = "synthetic-encrypted-checkpoint";
      yield* [];
      throw unavailableDatabase();
    });
    await f.executor.continueRun(f.run.id, "worker-1");
    expect(f.run).toMatchObject({
      status: "queued",
      leaseOwner: null,
      leaseExpiresAt: null,
      turnCheckpoint: "synthetic-encrypted-checkpoint",
    });
    expect(f.run.wakeAt).toBeInstanceOf(Date);
    expect(f.finalizeRun).not.toHaveBeenCalled();
    expect(f.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ name: "run.continue", availableAt: f.run.wakeAt }),
    );
  });

  it.each(["cancelled", "reclaimed"])(
    "does not revive %s work while handing it back",
    async (change) => {
      const f = fixture(async function* () {
        if (change === "cancelled") f.run.status = "cancelled";
        else f.run.leaseOwner = "worker-2";
        yield* [];
        throw unavailableDatabase();
      });
      await f.executor.continueRun(f.run.id, "worker-1");
      expect(f.run.status).toBe(change === "cancelled" ? "cancelled" : "running");
      expect(f.finalizeRun).not.toHaveBeenCalled();
      expect(f.enqueue).not.toHaveBeenCalledWith(expect.objectContaining({ name: "run.continue" }));
    },
  );

  it("leaves the durable queued run recoverable when publication fails", async () => {
    const f = fixture(async function* () {
      yield* [];
      throw unavailableDatabase();
    });
    f.enqueue.mockRejectedValueOnce(new Error("synthetic queue error"));
    await f.executor.continueRun(f.run.id, "worker-1");
    expect(f.run.status).toBe("queued");
    expect(f.run.wakeAt).toBeInstanceOf(Date);
    expect(f.finalizeRun).not.toHaveBeenCalled();
  });

  it("does not claim a handed-back run before its wake time", async () => {
    const f = fixture(async function* () {
      yield { type: "done", text: "done" };
    });
    f.run.wakeAt = new Date(Date.now() + 5_000);
    await f.executor.continueRun(f.run.id, "worker-1");
    expect(f.prisma.run.updateMany).not.toHaveBeenCalled();
    expect(f.runtimeRun).not.toHaveBeenCalled();
    expect(f.enqueue).toHaveBeenCalledWith(expect.objectContaining({ availableAt: f.run.wakeAt }));
  });

  it("retries the final database write without rerunning the model", async () => {
    vi.useFakeTimers();
    const f = fixture(async function* () {
      yield { type: "done", text: "Finished" };
    });
    f.finalizeRun.mockRejectedValueOnce(unavailableDatabase());
    const active = f.executor.continueRun(f.run.id, "worker-1");
    await vi.waitFor(() => expect(f.finalizeRun).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(200);
    await active;
    expect(f.runtimeRun).toHaveBeenCalledOnce();
    expect(f.finalizeRun).toHaveBeenCalledTimes(2);
    expect(f.finalizeRun.mock.calls[0]).toEqual(f.finalizeRun.mock.calls[1]);
    expect(f.finalizeRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "completed" }),
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
