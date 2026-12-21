import { isDeepStrictEqual } from "node:util";
import type { Actor, RpcInput } from "@rakazo/contracts";
import { COACH_HEALTH_METRICS } from "@rakazo/contracts";
import {
  ClientError,
  coachHealthRecordPrefix,
  coachHealthRecords,
  coachHealthValues,
  coachUnloggedWorkouts,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { canOpenCoach, loadSpaceContentKeys, Prisma } from "@rakazo/db";
import { readableEntry } from "./records.js";

function owner(actor: Actor) {
  return { spaceId: actor.spaceId, userId: actor.userId };
}

async function writeImport(
  tx: Prisma.TransactionClient,
  actor: Actor,
  { botId, source, date, readings }: RpcInput<"coach/health/import">,
) {
  if (!(await canOpenCoach(tx, actor, botId)))
    throw new ClientError("NOT_FOUND", "Coach is unavailable in this Space.");
  const records = coachHealthRecords(readings, source, date, new Set(COACH_HEALTH_METRICS[source]));
  const existing = new Map(
    (
      await tx.coachRecord.findMany({
        where: { ...owner(actor), recordId: { in: records.map(({ recordId }) => recordId) } },
      })
    ).map((row) => [row.recordId, row]),
  );
  // A workout already logged that day, by hand or from another phone, is not imported again.
  const ownWorkouts = coachHealthRecordPrefix("workouts", source);
  const logged = (
    await tx.coachRecord.findMany({
      where: {
        ...owner(actor),
        kind: "cardio",
        date,
        NOT: { recordId: { startsWith: ownWorkouts } },
      },
    })
  ).flatMap((row) => {
    const entry = readableEntry(row)?.entry;
    return entry?.kind === "cardio" ? [entry.minutes] : [];
  });
  const newWorkouts = records.flatMap((record) =>
    record.metric === "workouts" && !existing.has(record.recordId) && record.entry.kind === "cardio"
      ? [{ recordId: record.recordId, minutes: record.entry.minutes }]
      : [],
  );
  const { kept } = coachUnloggedWorkouts(newWorkouts, logged);
  const keptIds = new Set(kept.map(({ recordId }) => recordId));
  const result = { saved: 0, unchanged: 0, matched: newWorkouts.length - kept.length };
  for (const { recordId, metric, entry } of records) {
    if (metric === "workouts" && !existing.has(recordId) && !keptIds.has(recordId)) continue;
    const row = existing.get(recordId);
    const content = entry as Prisma.InputJsonObject;
    if (!row) {
      await tx.coachRecord.create({
        data: { ...owner(actor), recordId, kind: entry.kind, date, content },
      });
      result.saved++;
    } else if (
      row.kind === entry.kind &&
      row.date === date &&
      isDeepStrictEqual(readableEntry(row)?.entry, entry)
    )
      result.unchanged++;
    else {
      // The phone's value replaces the earlier import of the same day or sample.
      await tx.coachRecord.update({
        where: { id: row.id },
        data: { kind: entry.kind, date, content, revision: { increment: 1 } },
      });
      result.saved++;
    }
  }
  return result;
}

/** Saves a day's readings from the phone. A retry that races the first attempt finds its rows. */
export async function importCoachHealth(
  prisma: PrismaClient,
  actor: Actor,
  input: RpcInput<"coach/health/import">,
) {
  await loadSpaceContentKeys(prisma, actor.spaceId);
  const attempt = () => prisma.$transaction((tx) => writeImport(tx, actor, input));
  try {
    return await attempt();
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))
      throw error;
    return attempt();
  }
}

export async function forgetCoachHealth(
  prisma: PrismaClient,
  actor: Actor,
  { source, metric }: RpcInput<"coach/health/forget">,
) {
  const { count } = await prisma.coachRecord.deleteMany({
    where: { ...owner(actor), recordId: { startsWith: coachHealthRecordPrefix(metric, source) } },
  });
  return { removed: count };
}

export async function coachHealthDayValues(prisma: PrismaClient, actor: Actor, date: string) {
  const rows = await prisma.coachRecord.findMany({
    where: {
      ...owner(actor),
      date,
      kind: {
        in: [
          "steps",
          "distance",
          "active_energy",
          "sleep",
          "check_in",
          "cardio",
          "water",
          "recovery",
        ],
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
  return {
    values: coachHealthValues(
      rows.flatMap((row) => {
        const record = readableEntry(row);
        return record ? [{ recordId: row.recordId, entry: record.entry }] : [];
      }),
    ),
  };
}
