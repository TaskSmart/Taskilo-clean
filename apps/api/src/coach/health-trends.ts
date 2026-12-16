import type { Actor } from "@rakazo/contracts";
import { coachMeasurementTrends } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { readableEntry } from "./records.js";

/** Check-ins read for a trend; a year of daily check-ins with a typed and an imported copy fits. */
const CHECK_INS_READ = 800;

export async function coachMeasurementTrendValues(
  prisma: PrismaClient,
  actor: Actor,
  { through, days }: { through: string; days: number },
) {
  const from = new Date(`${through}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  const rows = await prisma.coachRecord.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      kind: "check_in",
      date: { gte: from.toISOString().slice(0, 10), lte: through },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: CHECK_INS_READ,
  });
  return {
    measurements: coachMeasurementTrends(
      rows.flatMap((row) => {
        const record = readableEntry(row);
        return record ? [{ date: row.date, entry: record.entry }] : [];
      }),
    ),
  };
}
