import { ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { setThreadSnoozeFor } from "@rakazo/db";
import type { ThreadTarget } from "./thread-target.js";

const MAX_SNOOZE_MS = 366 * 24 * 60 * 60 * 1000;

/** Snoozes the chat for this member, or wakes it with null. */
export async function setThreadSnooze(
  prisma: PrismaClient,
  actor: Actor,
  target: ThreadTarget,
  until: string | null,
  now = Date.now(),
) {
  const wake = until === null ? null : new Date(until);
  if (
    wake &&
    (!Number.isFinite(wake.getTime()) ||
      wake.getTime() <= now ||
      wake.getTime() - now > MAX_SNOOZE_MS)
  )
    throw new ORPCError("BAD_REQUEST", { message: "Pick a time within the next year" });
  await setThreadSnoozeFor(
    prisma,
    { threadId: target.threadId, spaceId: actor.spaceId, userId: actor.userId },
    wake,
  );
}
