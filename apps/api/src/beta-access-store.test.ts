import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { betaAccessStore } from "./beta-access-store.js";

const now = new Date("2026-10-25T12:00:00Z");
function setup() {
  const requests = {
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({ id: "beta", email: "tester@example.com", platform: "ios" }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    update: vi.fn().mockResolvedValue({}),
  };
  const quota = {
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const tx = { $executeRaw: vi.fn(), betaAccessRequest: requests, betaEmailQuota: quota };
  const prisma = { ...tx, $transaction: async (run: (client: typeof tx) => unknown) => run(tx) };
  return { store: betaAccessStore(prisma as unknown as PrismaClient), requests, quota, tx };
}

describe("beta database contract", () => {
  it("serializes reservation and stores a 24-hour hash claim with both quotas", async () => {
    const { store, requests, quota, tx } = setup();
    await store.reserve("tester@example.com", "ios", "hash", now);
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(requests.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          tokenHash: "hash",
          tokenExpiresAt: new Date("2026-10-26T12:00:00Z"),
        }),
      }),
    );
    expect(quota.upsert).toHaveBeenCalledTimes(2);
    expect(quota.findUnique.mock.calls[0]?.[0]?.where?.day).toMatch(/^2026-10-25:[a-f0-9]{64}$/);
  });
  it.each([
    { confirmedAt: now, requestedAt: new Date(0) },
    { confirmedAt: null, requestedAt: new Date(now.getTime() - 60_000) },
  ])("does not email a confirmed or cooling-down address", async (existing) => {
    const { store, requests, quota } = setup();
    requests.findUnique.mockResolvedValue(existing);
    expect(await store.reserve("tester@example.com", "ios", "hash", now)).toBeNull();
    expect(quota.upsert).not.toHaveBeenCalled();
    expect(requests.upsert).not.toHaveBeenCalled();
  });
  it("silently caps recipients at three confirmations per day across platforms", async () => {
    const { store, quota, requests } = setup();
    quota.findUnique.mockResolvedValue({ count: 3 });
    expect(await store.reserve("tester@example.com", "android", "hash", now)).toBeNull();
    expect(quota.upsert).not.toHaveBeenCalled();
    expect(requests.upsert).not.toHaveBeenCalled();
  });
  it("rejects the global daily cap inside the transaction before reserving a token", async () => {
    const { store, requests, quota } = setup();
    quota.upsert.mockResolvedValue({ count: 101 });
    await expect(store.reserve("tester@example.com", "ios", "hash", now)).rejects.toThrow(
      "daily limit",
    );
    expect(requests.upsert).not.toHaveBeenCalled();
  });
  it("only releases the failed token claim, never a newer request", async () => {
    const { store, requests } = setup();
    await store.release("beta", "old-hash");
    expect(requests.updateMany).toHaveBeenCalledWith({
      where: { id: "beta", tokenHash: "old-hash", confirmedAt: null },
      data: { requestedAt: new Date(0), tokenHash: null, tokenExpiresAt: null },
    });
  });
  it("consumes valid tokens with a conditional update and rejects racing consumers", async () => {
    const { store, requests } = setup();
    const record = {
      id: "beta",
      email: "tester@example.com",
      platform: "ios",
      confirmedAt: null,
      tokenExpiresAt: new Date(now.getTime() + 1),
    };
    requests.findUnique.mockResolvedValue(record);
    expect(await store.confirm("hash", now)).toEqual(record);
    expect(requests.updateMany).toHaveBeenCalledWith({
      where: { id: "beta", tokenHash: "hash", confirmedAt: null, tokenExpiresAt: { gt: now } },
      data: { confirmedAt: now, tokenHash: null, tokenExpiresAt: null },
    });
    requests.updateMany.mockResolvedValue({ count: 0 });
    expect(await store.confirm("hash", now)).toBeNull();
  });
  it("rejects expired tokens without updating them", async () => {
    const { store, requests } = setup();
    requests.findUnique.mockResolvedValue({ confirmedAt: null, tokenExpiresAt: now });
    expect(await store.confirm("hash", now)).toBeNull();
    expect(requests.updateMany).not.toHaveBeenCalled();
  });
});
