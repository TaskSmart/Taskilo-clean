import { routineWakeupJob } from "@rakazo/adapter-kit";
import { ownerTimezone } from "@rakazo/adapters";
import type { Actor, RpcInput } from "@rakazo/contracts";
import { CreateRoutineInput } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { routineNextRunAt, routineRowData } from "../routines/routines.js";

function scope(actor: Actor, botId: string) {
  return {
    userId: actor.userId,
    spaceId: actor.spaceId,
    botId,
    handler: "coach.shopping",
  } as const;
}
export async function shoppingReminder(prisma: PrismaClient, actor: Actor, botId: string) {
  const row = await prisma.routine.findFirst({ where: scope(actor, botId) });
  const match =
    row?.crons.length === 1 ? /^(\d{1,2}) (\d{1,2}) \* \* ([0-6])$/.exec(row.crons[0] ?? "") : null;
  return {
    active: row?.active ?? false,
    timezone: row?.timezone ?? (await ownerTimezone(prisma, actor.userId)),
    custom: !!row && !match,
    weekday: Number(match?.[3] ?? 6),
    time: match ? match[2]!.padStart(2, "0") + ":" + match[1]!.padStart(2, "0") : "09:00",
  };
}
export async function saveShoppingReminder(
  deps: RouterDeps,
  actor: Actor,
  input: RpcInput<"coach/nutrition/saveShoppingReminder">,
) {
  const { botId, weekday, time, active } = input;
  const [hour, minute] = time.split(":").map(Number);
  const where = scope(actor, botId);
  const row = await deps.prisma.$transaction(async (tx) => {
    // Serialize first-time setup across devices on this owner's account.
    await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${actor.userId} FOR UPDATE`;
    const existing = await tx.routine.findFirst({ where });
    if (!active) {
      if (!existing) return null;
      return tx.routine.update({
        where: { id: existing.id },
        data: { active: false, nextRunAt: null, resumeOnRestore: false },
      });
    }
    const timezone = existing?.timezone ?? (await ownerTimezone(tx, actor.userId));
    const crons = [`${minute} ${hour} * * ${weekday}`];
    const parsed = CreateRoutineInput.parse({
      botId,
      name: "Shopping reminder",
      prompt: "Check the shopping list for outstanding items.",
      crons,
      timezone,
      inChat: true,
      active,
    });
    const nextRunAt = routineNextRunAt(parsed);
    if (existing) {
      if (
        existing.crons.length !== 1 ||
        !/^\d{1,2} \d{1,2} \* \* [0-6]$/.test(existing.crons[0] ?? "")
      )
        throw new ClientError("CONFLICT", "Edit this custom schedule in Routines.");
      return tx.routine.update({
        where: { id: existing.id },
        data: { crons, active, nextRunAt, endsAt: null },
      });
    }
    return tx.routine.create({
      data: routineRowData(actor, { ...parsed, handler: where.handler }, nextRunAt),
    });
  });
  if (row?.nextRunAt) await deps.jobs.enqueue(routineWakeupJob(row.id, row.nextRunAt));
  return { active };
}
