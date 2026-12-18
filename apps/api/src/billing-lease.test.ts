import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lease = vi.hoisted(() => ({
  claimCheckoutLease: vi.fn(),
  renewCheckoutLease: vi.fn(),
  releaseCheckoutLease: vi.fn(),
  checkoutLeaseHeld: vi.fn(),
}));
vi.mock("@rakazo/db", () => lease);

import { withCheckoutLease } from "./billing-lease.js";

describe("billing lease lifecycle", () => {
  const prisma = {
    billingAccount: { findUnique: vi.fn().mockResolvedValue({ organizationId: "org" }) },
  } as unknown as PrismaClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    vi.mocked(prisma.billingAccount.findUnique).mockResolvedValue({
      organizationId: "org",
    } as never);
    lease.claimCheckoutLease.mockResolvedValue("generation");
    lease.renewCheckoutLease.mockResolvedValue(true);
    lease.releaseCheckoutLease.mockResolvedValue(undefined);
    lease.checkoutLeaseHeld.mockResolvedValue(true);
  });
  afterEach(() => vi.useRealTimers());

  it("keeps slow provider work leased without overlapping renewal queries", async () => {
    const work = deferred<string>();
    const renewal = deferred<boolean>();
    lease.renewCheckoutLease.mockReturnValueOnce(renewal.promise);
    const result = withCheckoutLease(prisma, "org", () => work.promise);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(lease.renewCheckoutLease).toHaveBeenCalledTimes(1);
    renewal.resolve(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(lease.renewCheckoutLease).toHaveBeenCalledTimes(2);
    work.resolve("url");
    await expect(result).resolves.toBe("url");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(lease.renewCheckoutLease).toHaveBeenCalledTimes(2);
    expect(lease.releaseCheckoutLease).toHaveBeenCalledExactlyOnceWith(prisma, "org", "generation");
  });

  it("waits for an in-flight renewal before releasing after provider failure", async () => {
    const work = deferred<never>();
    const renewal = deferred<boolean>();
    lease.renewCheckoutLease.mockReturnValueOnce(renewal.promise);
    const failure = new Error("provider failed");
    const result = withCheckoutLease(prisma, "org", () => work.promise);
    const rejection = expect(result).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(30_000);
    work.reject(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(lease.releaseCheckoutLease).not.toHaveBeenCalled();
    renewal.resolve(true);
    await rejection;
    expect(lease.releaseCheckoutLease).toHaveBeenCalledOnce();
  });

  it("retries a transient renewal error and still checks ownership before returning", async () => {
    const work = deferred<string>();
    lease.renewCheckoutLease.mockRejectedValueOnce(new Error("database unavailable"));
    const result = withCheckoutLease(prisma, "org", () => work.promise);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lease.renewCheckoutLease).toHaveBeenCalledTimes(2);
    lease.checkoutLeaseHeld.mockResolvedValue(false);
    work.resolve("unusable-url");
    await expect(result).rejects.toMatchObject({ code: "CONFLICT" });
    expect(lease.releaseCheckoutLease).toHaveBeenCalledOnce();
  });

  it("bounds waiting for another checkout and never starts provider work on timeout", async () => {
    lease.claimCheckoutLease.mockResolvedValue(null);
    const work = vi.fn();
    const result = withCheckoutLease(prisma, "org", work);
    const rejection = expect(result).rejects.toMatchObject({ code: "CONFLICT" });
    await vi.advanceTimersByTimeAsync(120_000);
    await rejection;
    expect(work).not.toHaveBeenCalled();
    expect(lease.releaseCheckoutLease).not.toHaveBeenCalled();
  });

  it("stops renewing aborted provider work but retains its lease until the call settles", async () => {
    const work = deferred<string>();
    const controller = new AbortController();
    const result = withCheckoutLease(prisma, "org", () => work.promise, controller.signal);
    const reason = new Error("deletion deadline");
    const rejection = expect(result).rejects.toBe(reason);
    await vi.advanceTimersByTimeAsync(30_000);
    controller.abort(reason);
    await rejection;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(lease.renewCheckoutLease).toHaveBeenCalledTimes(1);
    expect(lease.releaseCheckoutLease).not.toHaveBeenCalled();
    work.resolve("late result");
    await vi.advanceTimersByTimeAsync(0);
    expect(lease.releaseCheckoutLease).toHaveBeenCalledExactlyOnceWith(prisma, "org", "generation");
  });

  it("aborts acquisition without starting a provider operation or claiming again", async () => {
    lease.claimCheckoutLease.mockResolvedValue(null);
    const controller = new AbortController();
    const work = vi.fn();
    const reason = new Error("shutdown");
    const result = withCheckoutLease(prisma, "org", work, controller.signal);
    const rejection = expect(result).rejects.toBe(reason);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort(reason);
    await rejection;
    expect(lease.claimCheckoutLease).toHaveBeenCalledTimes(1);
    expect(work).not.toHaveBeenCalled();
    expect(lease.releaseCheckoutLease).not.toHaveBeenCalled();
  });
});
