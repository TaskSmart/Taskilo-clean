import { deferred } from "@rakazo/core/test-async";
import type {
  LocalAgentDevice,
  LocalAgentFolderGrant,
  LocalAgentRun,
  PrismaClient,
} from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import {
  continueRunWithLocalDispatch,
  localAgentFailure,
  reconcileLocalAgentRuns,
  startLocalAgentReconciler,
} from "./dispatch.js";

const now = new Date("2026-10-19T12:00:00Z");
function candidate(overrides: Partial<LocalAgentRun> = {}) {
  return {
    state: "running",
    updatedAt: now,
    dispatchedAt: now,
    cancelRequestedAt: null,
    device: {
      revokedAt: null,
      lastSeenAt: now,
      credentialExpiresAt: new Date(now.getTime() + 1_000_000),
    },
    folderGrant: { revokedAt: null },
    ...overrides,
  } as LocalAgentRun & { device: LocalAgentDevice; folderGrant: LocalAgentFolderGrant };
}

describe("local-agent worker dispatch", () => {
  it("visits every reconciliation page without starving later hosts", async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({
      runId: `run-${String(index).padStart(3, "0")}`,
      deviceId: "fixture-host",
    }));
    const findMany = vi
      .fn()
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([{ runId: "run-100", deviceId: "fixture-host" }]);
    const tx = {
      $queryRaw: vi.fn(),
      localAgentRun: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const prisma = {
      localAgentRun: { findMany },
      $transaction: async (fn: (value: typeof tx) => Promise<unknown>) => fn(tx),
    } as unknown as PrismaClient;
    expect(await reconcileLocalAgentRuns({ prisma, events: { notify: vi.fn() } })).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(findMany.mock.calls[1]?.[0]).toMatchObject({ where: { runId: { gt: "run-099" } } });
    expect(tx.localAgentRun.findUnique).toHaveBeenCalledTimes(101);
  });
  it("keeps host-backed turns out of the generic executor, including retries", async () => {
    const fallback = vi.fn();
    const findUnique = vi.fn().mockResolvedValue({ runId: "local-run" });
    const prisma = { localAgentRun: { findUnique } } as unknown as PrismaClient;
    await continueRunWithLocalDispatch(prisma, "local-run", fallback);
    await continueRunWithLocalDispatch(prisma, "local-run", fallback);
    expect(fallback).not.toHaveBeenCalled();
    findUnique.mockResolvedValue(null);
    await continueRunWithLocalDispatch(prisma, "cloud-run", fallback);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it("gives transient disconnects a bounded grace period", () => {
    const local = candidate();
    expect(localAgentFailure(local, new Date(now.getTime() + 119_999))).toBe(null);
    expect(localAgentFailure(local, new Date(now.getTime() + 120_000))).toBe("host_offline");
  });

  it("settles ambiguous starts and stalled cancellation without retrying", () => {
    expect(
      localAgentFailure(candidate({ state: "starting" }), new Date(now.getTime() + 30_000)),
    ).toBe("startup_timeout");
    expect(
      localAgentFailure(candidate({ cancelRequestedAt: now }), new Date(now.getTime() + 30_000)),
    ).toBe("cancellation_timeout");
  });

  it("classifies revocation, folder denial, and credential expiration", () => {
    const local = candidate();
    expect(localAgentFailure({ ...local, device: { ...local.device, revokedAt: now } }, now)).toBe(
      "device_revoked",
    );
    expect(
      localAgentFailure({ ...local, folderGrant: { ...local.folderGrant, revokedAt: now } }, now),
    ).toBe("folder_denied");
    expect(
      localAgentFailure({ ...local, device: { ...local.device, credentialExpiresAt: now } }, now),
    ).toBe("authentication_required");
    expect(
      localAgentFailure(candidate({ state: "completed" }), new Date(now.getTime() + 1_000_000)),
    ).toBe(null);
  });

  it("does not overlap reconciliation ticks and drains the active tick on shutdown", async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<[]>();
      const findMany = vi.fn().mockReturnValue(pending.promise);
      const stop = startLocalAgentReconciler({
        prisma: { localAgentRun: { findMany } } as unknown as PrismaClient,
        events: { notify: vi.fn() },
        onError: vi.fn(),
      });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(findMany).toHaveBeenCalledTimes(1);
      pending.resolve([]);
      await stop();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(findMany).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
