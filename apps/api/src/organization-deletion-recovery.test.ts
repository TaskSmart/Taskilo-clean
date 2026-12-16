import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OrganizationDeletionDeps } from "./organization-deletion.js";
import { finishStalledOrganizationDeletions } from "./organization-deletion.js";
import { startOrganizationDeletionRecovery } from "./organization-deletion-recovery.js";

const error = vi.hoisted(() => vi.fn());
vi.mock("./organization-deletion.js", () => ({ finishStalledOrganizationDeletions: vi.fn() }));
vi.mock("@rakazo/logging", () => ({ getLogger: () => ({ error }) }));
const deps = {} as OrganizationDeletionDeps;
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});
describe("organization deletion recovery lifecycle", () => {
  it("delays its first scan and never overlaps pending scans", async () => {
    let finish!: () => void;
    const finishGate = deferred();
    finish = finishGate.resolve;
    vi.mocked(finishStalledOrganizationDeletions)
      .mockReturnValueOnce(finishGate.promise)
      .mockResolvedValue(undefined);
    const controller = new AbortController();
    const stop = startOrganizationDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(finishStalledOrganizationDeletions).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_001);
    expect(finishStalledOrganizationDeletions).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(finishStalledOrganizationDeletions).toHaveBeenCalledTimes(2);
    controller.abort();
    await stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(finishStalledOrganizationDeletions).toHaveBeenCalledTimes(2);
  });
  it("reports a failed scan and retries the next interval", async () => {
    vi.mocked(finishStalledOrganizationDeletions)
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValue(undefined);
    const controller = new AbortController();
    const stop = startOrganizationDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(error).toHaveBeenCalledOnce();
    expect(finishStalledOrganizationDeletions).toHaveBeenCalledTimes(2);
    controller.abort();
    await stop();
  });
  it("drains an aborted pending attempt before releasing dependencies", async () => {
    let finish!: () => void;
    vi.mocked(finishStalledOrganizationDeletions).mockImplementation(
      (_deps, signal) =>
        new Promise<void>((resolve) => {
          finish = resolve;
          expect(signal.aborted).toBe(false);
        }),
    );
    const controller = new AbortController();
    const stop = startOrganizationDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(60_000);
    controller.abort();
    let drained = false;
    const stopping = stop().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).toBe(false);
    finish();
    await stopping;
    expect(drained).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("does not start after shutdown", async () => {
    const controller = new AbortController();
    controller.abort();
    const stop = startOrganizationDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(finishStalledOrganizationDeletions).not.toHaveBeenCalled();
    await stop();
  });
});
