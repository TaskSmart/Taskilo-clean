import { ORPCError } from "@orpc/server";
import { pollUntil } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  checkoutLeaseHeld,
  claimCheckoutLease,
  releaseCheckoutLease,
  renewCheckoutLease,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

const LEASE_MS = 120_000;
const POLL_MS = 250;

/** Checkout and cancellation hold the same renewable lease across provider calls. */
export async function withCheckoutLease<T>(
  prisma: PrismaClient,
  organizationId: string,
  work: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const heldId = await pollUntil(
    async () => {
      const id = await claimCheckoutLease(prisma, organizationId, LEASE_MS);
      if (id) return id;
      const account = await prisma.billingAccount.findUnique({
        where: { organizationId },
        select: { organizationId: true },
      });
      if (!account) throw busy();
      return false;
    },
    {
      intervalMs: POLL_MS,
      timeoutMs: LEASE_MS,
      signal,
      onTimeout: () => {
        throw busy();
      },
    },
  );
  let renewing: Promise<unknown> | undefined;
  const renew = setInterval(() => {
    if (signal?.aborted) return;
    renewing ??= renewCheckoutLease(prisma, organizationId, heldId, LEASE_MS)
      .catch((error) => getLogger().error("billing checkout lease renewal failed", error))
      .finally(() => {
        renewing = undefined;
      });
  }, LEASE_MS / 4);
  renew.unref();
  let settled = false;
  const pending = Promise.resolve()
    .then(() => {
      signal?.throwIfAborted();
      return work();
    })
    .finally(() => {
      settled = true;
    });
  const release = () =>
    releaseCheckoutLease(prisma, organizationId, heldId).catch((error) =>
      getLogger().error("billing checkout lease release failed", error),
    );
  try {
    const result = await whileActive(pending, signal);
    signal?.throwIfAborted();
    if (!(await checkoutLeaseHeld(prisma, organizationId, heldId))) throw busy();
    return result;
  } finally {
    clearInterval(renew);
    if (signal?.aborted && !settled) {
      // An already-sent provider call may still finish. Keep its lease until it
      // settles or expires; never allow the aborted attempt to renew indefinitely.
      void pending.then(release, release);
    } else {
      await renewing;
      await release();
    }
  }
}

async function whileActive<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending;
  signal.throwIfAborted();
  let abort!: () => void;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

function busy() {
  return new ORPCError("CONFLICT", { message: "Billing is busy; try again shortly" });
}
