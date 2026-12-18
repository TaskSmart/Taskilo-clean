import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pauseComputerForTakeover } from "./computer-pause.js";

const input = { computerId: "computer", botId: "bot", spaceId: "space", userId: "user" };
function setup(status = "running", checkpoint: string | null = null) {
  const tx = {
    $queryRaw: vi.fn(),
    computer: {
      findUnique: vi.fn(async () => ({ controlRunId: null })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    attempt: { count: vi.fn(async () => 0) },
    run: {
      count: vi.fn(async () => 0),
      findFirst: vi.fn(
        async (): Promise<{ id: string; status: string; checkpoint: string | null } | null> => ({
          id: "run",
          status,
          checkpoint,
        }),
      ),
      findUnique: vi.fn(async () => ({
        status: "waiting_takeover",
        checkpoint: "takeover-paused",
      })),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (tx: unknown) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  return { tx, prisma };
}
afterEach(() => vi.useRealTimers());
describe("manual takeover pause", () => {
  it("reserves an idle computer before a queued worker can enter", async () => {
    const { tx, prisma } = setup();
    tx.run.findFirst.mockResolvedValue(null);
    const pause = await pauseComputerForTakeover(prisma, input);
    expect(pause.runId).toBeNull();
    expect(pause.reservationId).toMatch(/^pause:bot:/);
    expect(tx.computer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { controlRunId: pause.reservationId } }),
    );
  });

  it("waits for worker acknowledgement before granting control", async () => {
    vi.useFakeTimers();
    const { tx, prisma } = setup();
    tx.run.findUnique.mockResolvedValueOnce({
      status: "waiting_takeover",
      checkpoint: "takeover-pausing",
    });
    let completed = false;
    const work = pauseComputerForTakeover(prisma, input).then((value) => {
      completed = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(50);
    expect(completed).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await work).toEqual({ runId: "run", reservationId: "run" });
    expect(tx.run.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          checkpoint: "takeover-pausing",
          status: "waiting_takeover",
        }),
      }),
    );
  });
  it("does not grant control when a worker cannot acknowledge", async () => {
    vi.useFakeTimers();
    const { tx, prisma } = setup();
    tx.run.findUnique.mockResolvedValue({
      status: "waiting_takeover",
      checkpoint: "takeover-pausing",
    });
    const work = expect(pauseComputerForTakeover(prisma, input)).rejects.toThrow(/still stopping/);
    await vi.advanceTimersByTimeAsync(15_100);
    await work;
    expect(tx.run.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { checkpoint: null } }),
    );
  });
  it("fences a leased run before it can start executing", async () => {
    const { tx, prisma } = setup("leased");
    await pauseComputerForTakeover(prisma, input);
    expect(tx.run.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ checkpoint: "takeover-paused" }) }),
    );
  });
  it("refuses takeover when another bot still has running work on the same computer", async () => {
    const { tx, prisma } = setup();
    tx.run.count.mockResolvedValue(1);
    await expect(pauseComputerForTakeover(prisma, input)).rejects.toThrow(/other bots/);
    expect(tx.run.updateMany).not.toHaveBeenCalled();
    expect(tx.run.findFirst).not.toHaveBeenCalled();
  });
});
