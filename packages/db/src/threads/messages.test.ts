import { describe, expect, it, vi } from "vitest";
import type { Prisma, PrismaClient } from "../database/client.js";
import type * as RowSecurity from "../database/row-security.js";
import { appendEventInTransaction } from "./events.js";
import {
  createThreadMessage,
  createThreadMessageInTransaction,
  loadRunHistoryMessages,
  RunHistoryWriteError,
} from "./messages.js";
import type * as ThreadReads from "./thread-reads.js";
import { markThreadUnreadForMembers } from "./thread-reads.js";

function transaction() {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    $executeRaw: vi.fn().mockResolvedValue(0),
    thread: {
      update: vi.fn().mockResolvedValue({
        nextMessageSeq: 1,
        spaceId: "space-1",
        helperBotId: null as string | null,
      }),
    },
    run: { findUnique: vi.fn().mockResolvedValue({ status: "running", trigger: "user" }) },
    message: { create: vi.fn(async (_input: unknown) => ({ id: "message-1" })) },
  };
}

describe("createThreadMessageInTransaction", () => {
  it("allows an automated bot message to opt out of unread without changing the default", async () => {
    const silent = transaction();
    await createThreadMessageInTransaction(silent as unknown as Prisma.TransactionClient, {
      threadId: "thread-1",
      role: "bot",
      blocks: [{ kind: "steps", steps: [{ label: "Checked status", count: 1 }] }],
      markUnread: false,
    });
    expect(unreadFanOut(silent)).toBeUndefined();
    const visible = transaction();
    await createThreadMessageInTransaction(visible as unknown as Prisma.TransactionClient, {
      threadId: "thread-1",
      role: "bot",
      blocks: [{ kind: "text", text: "Daily report ready" }],
    });
    expect(unreadFanOut(visible)).toBeDefined();
  });

  it("delivers personal unread state with the authenticated sender excluded", async () => {
    vi.mocked(markThreadUnreadForMembers).mockClear();
    const tx = transaction();
    await createThreadMessageInTransaction(tx as unknown as Prisma.TransactionClient, {
      threadId: "thread-1",
      role: "user",
      authorUserId: "actual-sender",
      blocks: [{ kind: "text", text: "Hello" }],
    });
    expect(markThreadUnreadForMembers).toHaveBeenCalledWith(tx, {
      threadId: "thread-1",
      spaceId: "space-1",
      seq: 0,
      exceptUserId: "actual-sender",
    });
  });

  it.each(["system", "silent", "helper", "peer reply", "background reply", "tool-only"])(
    "keeps %s activity out of personal unread delivery",
    async (kind) => {
      vi.mocked(markThreadUnreadForMembers).mockClear();
      const tx = transaction();
      if (kind === "helper")
        tx.thread.update.mockResolvedValue({
          nextMessageSeq: 1,
          spaceId: "space-1",
          helperBotId: "helper-bot",
        });
      if (kind === "peer reply")
        tx.run.findUnique.mockResolvedValue({ status: "running", trigger: "bot_message" });
      if (kind === "background reply")
        tx.run.findUnique.mockResolvedValue({ status: "running", trigger: "tickets" });
      await createThreadMessageInTransaction(tx as unknown as Prisma.TransactionClient, {
        threadId: "thread-1",
        role: kind === "system" ? "system" : "bot",
        runId: "run-1",
        blocks: kind === "tool-only" ? [] : [{ kind: "text", text: "Internal activity" }],
        ...(kind === "silent" ? { markUnread: false } : {}),
      });
      expect(tx.message.create).toHaveBeenCalledOnce();
      expect(markThreadUnreadForMembers).not.toHaveBeenCalled();
    },
  );

  it("rejects a cancelled run unless the terminal echo opts in", async () => {
    const tx = transaction();
    tx.run.findUnique.mockResolvedValue({ status: "cancelled", startedAt: new Date() });
    const input = {
      threadId: "thread-1",
      role: "bot" as const,
      blocks: [{ kind: "text" as const, text: "Stopped. This stayed queued without starting." }],
      runId: "run-1",
    };
    await expect(
      createThreadMessageInTransaction(tx as unknown as Prisma.TransactionClient, input),
    ).rejects.toBeInstanceOf(RunHistoryWriteError);
    await createThreadMessageInTransaction(tx as unknown as Prisma.TransactionClient, {
      ...input,
      allowCancelledRun: true,
    });
    expect(tx.message.create).toHaveBeenCalledOnce();
  });

  it("marks a person's message unread for everyone else in the Space, not them", async () => {
    const tx = transaction();
    await createThreadMessageInTransaction(tx as unknown as Prisma.TransactionClient, {
      threadId: "thread-1",
      role: "user",
      blocks: [{ kind: "text", text: "Saturday works" }],
      authorUserId: "user-a",
    });
    const [, ...values] = unreadFanOut(tx) ?? [];
    expect(values).toEqual(["thread-1", -1, "space-1", "user-a"]);
    const anonymous = transaction();
    await createThreadMessageInTransaction(anonymous as unknown as Prisma.TransactionClient, {
      threadId: "thread-1",
      role: "user",
      blocks: [{ kind: "text", text: "From a webhook" }],
    });
    expect(unreadFanOut(anonymous)).toBeUndefined();
  });
});

describe("createThreadMessage", () => {
  it("reruns the whole transaction after a mid-write deadlock", async () => {
    const deadlock = Object.assign(new Error("write conflict or a deadlock"), { code: "P2034" });
    const tx = transaction();
    // The sequence already advanced when the insert deadlocks; Postgres rolls both back.
    tx.message.create.mockRejectedValueOnce(deadlock);
    const run = vi.fn(async (callback: (client: typeof tx) => unknown) => callback(tx));

    await expect(
      createThreadMessage({ $transaction: run } as unknown as PrismaClient, {
        threadId: "thread-1",
        role: "bot",
        blocks: [{ kind: "text", text: "Done" }],
      }),
    ).resolves.toEqual({ id: "message-1" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(tx.thread.update).toHaveBeenCalledTimes(2);
    expect(tx.message.create).toHaveBeenCalledTimes(2);
  });

  it("does not retry other errors", async () => {
    const run = vi.fn().mockRejectedValue(new Error("unique constraint"));

    await expect(
      createThreadMessage({ $transaction: run } as unknown as PrismaClient, {
        threadId: "thread-1",
        role: "user",
        blocks: [{ kind: "text", text: "hi" }],
      }),
    ).rejects.toThrow("unique constraint");
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("hidden tool history boundaries", () => {
  const scope = {
    id: "run1",
    threadId: "thread1",
    spaceId: "space1",
    userId: "user1",
    botId: "bot1",
  };
  const blocks = [
    {
      kind: "steps" as const,
      steps: [
        {
          label: "Shell",
          count: 1,
          tool: "shell",
          calls: [{ arguments: "{}", result: "PRIVATE-RESULT" }],
        },
      ],
    },
  ];
  it("writes evidence separately only for run-owned bot messages", async () => {
    const tx = transaction();
    await createThreadMessageInTransaction(tx as never, {
      threadId: "thread1",
      role: "bot",
      blocks,
      botId: "bot1",
      runId: "run1",
    });
    const saved = tx.message.create.mock.calls[0]![0] as {
      data: { blocks: unknown; toolHistory?: string };
    };
    expect(JSON.stringify(saved.data.blocks)).not.toContain("PRIVATE-RESULT");
    expect(saved.data.toolHistory).toContain("PRIVATE-RESULT");
    const user = transaction();
    await createThreadMessageInTransaction(user as never, {
      threadId: "thread1",
      role: "user",
      blocks,
    });
    expect(
      (user.message.create.mock.calls[0]![0] as typeof saved).data.toolHistory,
    ).toBeUndefined();
  });
  it("selects hidden history only from the same owner/space/thread/bot and surviving run", async () => {
    const findMany = vi.fn(async (_query: unknown) => [
      { id: "own", role: "bot", botId: "bot1", runId: "prior", toolHistory: "own evidence" },
      { id: "peer", role: "bot", botId: "bot2", runId: "peer", toolHistory: "peer evidence" },
      {
        id: "missing",
        role: "bot",
        botId: "bot1",
        runId: "deleted",
        toolHistory: "deleted evidence",
      },
    ]);
    const runs = vi.fn(async (_query: unknown) => [{ id: "prior" }]);
    const rows = await loadRunHistoryMessages(
      { message: { findMany }, run: { findMany: runs } } as never,
      scope,
      100,
    );
    expect(findMany.mock.calls[0]![0]).toMatchObject({
      where: { threadId: "thread1", thread: { spaceId: "space1" } },
      select: { toolHistory: true },
    });
    expect(runs.mock.calls[0]![0]).toMatchObject({
      where: { userId: "user1", spaceId: "space1", botId: "bot1", threadId: "thread1" },
    });
    expect(rows.map((row) => row.toolHistory)).toEqual(["own evidence", null, null]);
  });
});

it("never places hidden tool evidence in a thread event, including finalization events", async () => {
  const create = vi.fn(async (_input: unknown) => ({ id: "event1" }));
  const tx = { thread: { update: async () => ({ nextEventSeq: 1 }) }, event: { create } };
  await appendEventInTransaction(tx as never, {
    spaceId: "s1",
    threadId: "t1",
    botId: "b1",
    type: "thread.message.created",
    payload: {
      messageId: "m1",
      role: "bot",
      blocks: [
        {
          kind: "steps",
          steps: [{ label: "Shell", count: 1, tool: "shell", calls: [{ result: "PRIVATE" }] }],
        },
      ],
    },
  });
  const data = create.mock.calls[0]![0];
  expect(JSON.stringify(data)).not.toContain("PRIVATE");
  expect(data).toMatchObject({
    data: { payload: { blocks: [{ kind: "steps", steps: [{ label: "Shell", count: 1 }] }] } },
  });
});

// The restricted PostgreSQL suites cover fanout and clear atomically; these fixtures isolate orchestration.
vi.mock("../database/row-security.js", async (importOriginal) => ({
  ...(await importOriginal<typeof RowSecurity>()),
  runAsSystemInTransaction: (_tx: unknown, _reason: string, run: () => Promise<unknown>) => run(),
}));
vi.mock("./thread-reads.js", async (importOriginal) => ({
  ...(await importOriginal<typeof ThreadReads>()),
  markThreadUnreadForMembers: vi.fn(
    (await importOriginal<typeof ThreadReads>()).markThreadUnreadForMembers,
  ),
  clearThreadReads: vi.fn(),
}));

/** The statement that marked the chat unread for the Space's members, if any. */
function unreadFanOut(tx: ReturnType<typeof transaction>) {
  return tx.$executeRaw.mock.calls.find(([sql]) =>
    (sql as TemplateStringsArray).join("?").includes("INSERT INTO thread_reads"),
  );
}
