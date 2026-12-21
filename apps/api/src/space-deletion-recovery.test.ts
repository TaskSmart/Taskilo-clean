import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startSpaceDeletionRecovery } from "./space-deletion-recovery.js";
import type { SpaceDeletionDeps } from "./spaces/space-deletion.js";
import { finishStalledSpaceDeletions } from "./spaces/space-deletion.js";

const error = vi.hoisted(() => vi.fn());
vi.mock("./spaces/space-deletion.js", () => ({ finishStalledSpaceDeletions: vi.fn() }));
vi.mock("@rakazo/logging", () => ({ getLogger: () => ({ error }) }));
const deps = {} as SpaceDeletionDeps;
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
});
describe("Space content deletion recovery lifecycle", () => {
  it("delays its first scan and never overlaps pending scans", async () => {
    let finish!: () => void;
    const finishGate = deferred();
    finish = finishGate.resolve;
    vi.mocked(finishStalledSpaceDeletions)
      .mockReturnValueOnce(finishGate.promise)
      .mockResolvedValue(undefined);
    const controller = new AbortController();
    const stop = startSpaceDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(finishStalledSpaceDeletions).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120_001);
    expect(finishStalledSpaceDeletions).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(finishStalledSpaceDeletions).toHaveBeenCalledTimes(2);
    controller.abort();
    await stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(finishStalledSpaceDeletions).toHaveBeenCalledTimes(2);
  });
  it("reports a failed scan and retries the next interval", async () => {
    vi.mocked(finishStalledSpaceDeletions)
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValue(undefined);
    const controller = new AbortController();
    const stop = startSpaceDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(error).toHaveBeenCalledOnce();
    expect(finishStalledSpaceDeletions).toHaveBeenCalledTimes(2);
    controller.abort();
    await stop();
  });
  it("drains an aborted pending attempt before releasing dependencies", async () => {
    let finish!: () => void;
    vi.mocked(finishStalledSpaceDeletions).mockImplementation(
      (_deps, signal) =>
        new Promise<void>((resolve) => {
          finish = resolve;
          expect(signal.aborted).toBe(false);
        }),
    );
    const controller = new AbortController();
    const stop = startSpaceDeletionRecovery(deps, controller.signal);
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
    const stop = startSpaceDeletionRecovery(deps, controller.signal);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(finishStalledSpaceDeletions).not.toHaveBeenCalled();
    await stop();
  });
});
