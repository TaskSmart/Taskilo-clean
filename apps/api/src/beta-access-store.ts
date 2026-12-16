import { createHash } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";

export type BetaPlatform = "ios" | "android";
export interface BetaRequest {
  id: string;
  email: string;
  platform: string;
}
export interface BetaAccessStore {
  reserve(
    email: string,
    platform: BetaPlatform,
    hash: string,
    now: Date,
  ): Promise<BetaRequest | null>;
  release(id: string, hash: string): Promise<void>;
  confirm(hash: string, now: Date): Promise<BetaRequest | null>;
  delivered(id: string, now: Date): Promise<void>;
}

/** The lock serializes only short database work, never SMTP delivery. */
export function betaAccessStore(prisma: PrismaClient): BetaAccessStore {
  return {
    reserve: (email, platform, tokenHash, now) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(872015)`;
        const cutoff = new Date(now.getTime() - 7 * 86_400_000);
        await tx.betaAccessRequest.deleteMany({
          where: { confirmedAt: null, createdAt: { lt: cutoff } },
        });
        await tx.betaAccessRequest.deleteMany({
          where: { confirmedAt: { lt: new Date(now.getTime() - 365 * 86_400_000) } },
        });
        const existing = await tx.betaAccessRequest.findUnique({
          where: { email_platform: { email, platform } },
        });
        if (
          existing?.confirmedAt ||
          (existing && now.getTime() - existing.requestedAt.getTime() < 15 * 60_000)
        )
          return null;
        const day = now.toISOString().slice(0, 10);
        await tx.betaEmailQuota.deleteMany({
          where: { day: { lt: cutoff.toISOString().slice(0, 10) } },
        });
        // Share the recipient cap across both platforms without storing another email copy.
        const recipientDay = `${day}:${createHash("sha256").update(email).digest("hex")}`;
        const recipientQuota = await tx.betaEmailQuota.findUnique({ where: { day: recipientDay } });
        if (recipientQuota && recipientQuota.count >= 3) return null;
        const quota = await tx.betaEmailQuota.upsert({
          where: { day },
          create: { day, count: 1 },
          update: { count: { increment: 1 } },
        });
        // At most 100 confirmation messages/day, with at most one follow-up each.
        if (quota.count > 100) throw new Error("Beta email daily limit reached");
        await tx.betaEmailQuota.upsert({
          where: { day: recipientDay },
          create: { day: recipientDay, count: 1 },
          update: { count: { increment: 1 } },
        });
        const data = {
          tokenHash,
          tokenExpiresAt: new Date(now.getTime() + 86_400_000),
          requestedAt: now,
        };
        return tx.betaAccessRequest.upsert({
          where: { email_platform: { email, platform } },
          create: { email, platform, ...data },
          update: data,
        });
      }),
    async release(id, tokenHash) {
      await prisma.betaAccessRequest.updateMany({
        where: { id, tokenHash, confirmedAt: null },
        data: { requestedAt: new Date(0), tokenHash: null, tokenExpiresAt: null },
      });
    },
    confirm: (tokenHash, now) =>
      prisma.$transaction(async (tx) => {
        const record = await tx.betaAccessRequest.findUnique({ where: { tokenHash } });
        if (!record || record.confirmedAt || !record.tokenExpiresAt || record.tokenExpiresAt <= now)
          return null;
        const claimed = await tx.betaAccessRequest.updateMany({
          where: { id: record.id, tokenHash, confirmedAt: null, tokenExpiresAt: { gt: now } },
          data: { confirmedAt: now, tokenHash: null, tokenExpiresAt: null },
        });
        return claimed.count === 1 ? record : null;
      }),
    async delivered(id, now) {
      await prisma.betaAccessRequest.update({ where: { id }, data: { instructionsSentAt: now } });
    },
  };
}
