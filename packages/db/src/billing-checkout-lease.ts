import { randomUUID } from "node:crypto";
import type { PrismaClient } from "./database/client.js";
import { Prisma } from "./database/client.js";

function duration(ttlMs: number) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 600_000)
    throw new Error("Invalid checkout lease duration");
  return ttlMs;
}

/** Coordinate provider operations across API instances without holding a connection. */
export async function claimCheckoutLease(
  prisma: PrismaClient,
  organizationId: string,
  ttlMs: number,
): Promise<string | null> {
  const leaseId = randomUUID();
  const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
    UPDATE billing_accounts SET "checkoutLeaseId" = ${leaseId},
      "checkoutLeaseExpiresAt" = clock_timestamp() + ${duration(ttlMs)} * interval '1 millisecond'
    WHERE "organizationId" = ${organizationId}
      AND ("checkoutLeaseExpiresAt" IS NULL OR "checkoutLeaseExpiresAt" <= clock_timestamp())
    RETURNING "organizationId"`);
  return rows.length ? leaseId : null;
}

/** An expired holder cannot resurrect its lease, even before another worker claims it. */
export async function renewCheckoutLease(
  prisma: PrismaClient,
  organizationId: string,
  leaseId: string,
  ttlMs: number,
): Promise<boolean> {
  const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
    UPDATE billing_accounts
    SET "checkoutLeaseExpiresAt" = clock_timestamp() + ${duration(ttlMs)} * interval '1 millisecond'
    WHERE "organizationId" = ${organizationId} AND "checkoutLeaseId" = ${leaseId}
      AND "checkoutLeaseExpiresAt" > clock_timestamp()
    RETURNING "organizationId"`);
  return rows.length > 0;
}

export async function releaseCheckoutLease(
  prisma: PrismaClient,
  organizationId: string,
  leaseId: string,
): Promise<void> {
  await prisma.billingAccount.updateMany({
    where: { organizationId, checkoutLeaseId: leaseId },
    data: { checkoutLeaseId: null, checkoutLeaseExpiresAt: null },
  });
}

/** A result from a lost or expired generation must never reach a client. */
export async function checkoutLeaseHeld(
  prisma: PrismaClient,
  organizationId: string,
  leaseId: string,
): Promise<boolean> {
  const rows = await prisma.$queryRaw<unknown[]>(Prisma.sql`
    SELECT 1 FROM billing_accounts
    WHERE "organizationId" = ${organizationId} AND "checkoutLeaseId" = ${leaseId}
      AND "checkoutLeaseExpiresAt" > clock_timestamp()`);
  return rows.length > 0;
}
