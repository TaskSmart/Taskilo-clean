import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { pollUntil } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";

/** Grant control only after the worker acknowledges that its tool calls have settled. */
export async function pauseComputerForTakeover(
  prisma: PrismaClient,
  input: {
    computerId: string;
    botId: string;
    spaceId: string;
    userId: string;
    signal?: AbortSignal;
  },
): Promise<{ runId: string | null; reservationId: string }> {
  const pause = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM computers WHERE id = ${input.computerId} AND "spaceId" = ${input.spaceId} FOR UPDATE`;
    const computer = await tx.computer.findUnique({
      where: { id: input.computerId },
      select: { controlRunId: true },
    });
    const prior = computer?.controlRunId ?? null;
    const reservationId = prior ?? `pause:${input.botId}:${randomUUID()}`;
    const reserved = await tx.computer.updateMany({
      where: {
        id: input.computerId,
        spaceId: input.spaceId,
        maintenanceId: null,
        controlHolder: { not: "user" },
        controlRunId: prior,
      },
      data: { controlRunId: reservationId },
    });
    if (reserved.count !== 1)
      throw new ORPCError("CONFLICT", { message: "Computer control changed. Try again." });
    const peers = await tx.run.count({
      where: {
        spaceId: input.spaceId,
        botId: { not: input.botId },
        status: { in: ["leased", "running"] },
        bot: { computerId: input.computerId },
      },
    });
    if (peers)
      throw new ORPCError("CONFLICT", {
        message: "Stop the other bots on this computer before taking control.",
      });
    const run = await tx.run.findFirst({
      where: {
        spaceId: input.spaceId,
        userId: input.userId,
        botId: input.botId,
        status: { in: ["leased", "running", "waiting_takeover"] },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, checkpoint: true },
    });
    if (prior && prior !== run?.id && !prior.startsWith(`pause:${input.botId}:`))
      throw new ORPCError("CONFLICT", { message: "Another handoff is pending on this computer." });
    if (!run) return { runId: null, reservationId };
    if (run.status === "waiting_takeover") {
      await tx.computer.updateMany({
        where: { id: input.computerId, controlRunId: reservationId },
        data: { controlRunId: run.id },
      });
      return { runId: run.id, reservationId: run.id };
    }
    const bound = await tx.computer.updateMany({
      where: {
        id: input.computerId,
        spaceId: input.spaceId,
        maintenanceId: null,
        controlHolder: { not: "user" },
        controlRunId: reservationId,
      },
      data: { controlRunId: run.id },
    });
    if (bound.count !== 1)
      throw new ORPCError("CONFLICT", { message: "Computer control changed. Try again." });
    // A leased run cannot enter execution after this transaction changes its status.
    // A prior running attempt still needs to acknowledge its own shutdown.
    const inactive =
      run.status === "leased" &&
      (await tx.attempt.count({ where: { runId: run.id, status: "running" } })) === 0;
    const paused = await tx.run.updateMany({
      where: { id: run.id, status: run.status },
      data: {
        status: "waiting_takeover",
        checkpoint: inactive ? "takeover-paused" : "takeover-pausing",
        leaseOwner: null,
        leaseExpiresAt: null,
      },
    });
    if (paused.count !== 1)
      throw new ORPCError("CONFLICT", { message: "The bot changed state. Try again." });
    return { runId: run.id, reservationId: run.id };
  });
  const { runId } = pause;
  if (!runId) return pause;
  return pollUntil(
    async () => {
      input.signal?.throwIfAborted();
      const run = await prisma.run.findUnique({
        where: { id: runId },
        select: { status: true, checkpoint: true },
      });
      if (run?.status !== "waiting_takeover")
        throw new ORPCError("CONFLICT", { message: "The bot changed state. Try again." });
      if (run.checkpoint !== "takeover-pausing") {
        if (run.checkpoint === "takeover-paused")
          await prisma.run.updateMany({
            where: { id: runId, checkpoint: "takeover-paused", status: "waiting_takeover" },
            data: { checkpoint: null },
          });
        return pause;
      }
      return false;
    },
    {
      intervalMs: 100,
      timeoutMs: 15_000,
      signal: input.signal,
      onTimeout: () => {
        throw new ORPCError("CONFLICT", {
          message: "The bot is still stopping. Try taking control again.",
        });
      },
    },
  );
}
