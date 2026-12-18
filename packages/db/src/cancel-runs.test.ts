import { ACTIVE_RUN_STATUSES } from "@rakazo/core";
import { expect, it, vi } from "vitest";
import { cancelRunsInTransaction } from "./runs/cancel-runs.js";

it.each(["completed", "failed", "cancelled"])(
  "preserves a run that became %s after selection",
  async (status) => {
    const completedAt = new Date("2026-11-12T12:00:00Z");
    const finished = { id: "finished", taskId: "finished-task", status, completedAt };
    const active = {
      id: "active",
      taskId: "active-task",
      status: "running",
      completedAt: null as Date | null,
    };
    const rows = [finished, active];
    const tx = {
      externalEffect: { deleteMany: vi.fn() },
      message: { findMany: vi.fn(async () => []) },
      secret: { deleteMany: vi.fn() },
      run: {
        updateMany: vi.fn(),
        findMany: vi.fn(async () => []),
        updateManyAndReturn: vi.fn(
          async ({
            where,
            data,
          }: {
            where: { id: { in: string[] }; status: { in: string[] } };
            data: { status: string; completedAt: Date };
          }) => {
            const changed = rows.filter(
              (row) => where.id.in.includes(row.id) && where.status.in.includes(row.status),
            );
            for (const row of changed) Object.assign(row, data);
            return changed.map(({ id }) => ({ id }));
          },
        ),
      },
      attempt: { updateMany: vi.fn() },
      task: { updateMany: vi.fn() },
    };
    const now = new Date();
    expect(await cancelRunsInTransaction(tx as never, rows, now)).toEqual([active]);
    expect(finished.status).toBe(status);
    expect(finished.completedAt).toBe(completedAt);
    expect(active.status).toBe("cancelled");
    expect(tx.run.updateManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["finished", "active"] }, status: { in: [...ACTIVE_RUN_STATUSES] } },
      }),
    );
    expect(tx.attempt.updateMany).toHaveBeenCalledWith({
      where: { runId: { in: ["active"] }, status: "running" },
      data: { status: "cancelled", finishedAt: now },
    });
    expect(tx.task.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["active-task"] } },
      data: { status: "cancelled" },
    });
  },
);

it("does not cancel a task or attempt when all selected runs have already finished", async () => {
  const tx = {
    externalEffect: { deleteMany: vi.fn() },
    message: { findMany: vi.fn(async () => []) },
    secret: { deleteMany: vi.fn() },
    run: {
      updateMany: vi.fn(),
      findMany: vi.fn(async () => []),
      updateManyAndReturn: vi.fn(async () => []),
    },
    attempt: { updateMany: vi.fn() },
    task: { updateMany: vi.fn() },
  };
  expect(
    await cancelRunsInTransaction(tx as never, [{ id: "run", taskId: "task" }], new Date()),
  ).toEqual([]);
  expect(tx.attempt.updateMany).not.toHaveBeenCalled();
  expect(tx.task.updateMany).not.toHaveBeenCalled();
});
