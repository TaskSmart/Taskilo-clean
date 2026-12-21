import type { Actor, CoachEntry, CoachKind, RpcOutput } from "@rakazo/contracts";
import { CoachPayload } from "@rakazo/contracts";
import { coachHealthDay } from "@rakazo/core";
import type { CoachRecord, PrismaClient } from "../database/client.js";
import {
  JsonColumnMismatchError,
  readJsonColumn,
  reportJsonColumnOnce,
} from "../database/json-column.js";

export function storedCoachEntry(row: CoachRecord): CoachEntry {
  return {
    id: row.recordId,
    date: row.date,
    revision: row.revision,
    entry: readJsonColumn(
      CoachPayload,
      row.content,
      {
        table: "CoachRecord",
        column: "content",
        id: row.id,
      },
      "reject",
    ),
  };
}

/** A stored row as an entry, or null after reporting a row that no longer reads. */
export function readableCoachEntry(row: CoachRecord) {
  try {
    return storedCoachEntry(row);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("A Coach entry cannot be read", error.row);
    return null;
  }
}

function emptySummary(): RpcOutput<"coach/today"> {
  return {
    kcal: 0,
    knownItems: 0,
    unknownItems: 0,
    includesEstimates: false,
    estimatedKcal: 0,
    unreadableMeals: 0,
    meals: 0,
    completedWorkouts: 0,
    cardioMinutes: 0,
    cardio: { sessions: 0, kilometers: null, longestKm: null, incomplete: false },
    steps: null,
    stepSource: null,
    weightKg: null,
    waistCm: null,
    bodyFatPercent: null,
    waterMl: 0,
    sleepMinutes: null,
    distanceMeters: null,
    activeKcal: null,
    healthSources: {},
    target: null,
  };
}

/** Kinds whose day value comes from `coachHealthDay`: device totals and body measurements. */
const healthKinds = new Set<string>([
  "steps",
  "distance",
  "active_energy",
  "check_in",
  "recovery",
  "sleep",
  "water",
]);

/** The same totals back Today, Progress, reports and private Coach answers. */
export async function readCoachDays(
  prisma: Pick<PrismaClient, "coachRecord">,
  actor: Pick<Actor, "userId" | "spaceId">,
  dates: string[],
  kinds: CoachKind[] = [
    "meal",
    "workout",
    "cardio",
    "steps",
    "distance",
    "active_energy",
    "check_in",
    "recovery",
    "water",
    "sleep",
  ],
) {
  const entries: CoachEntry[] = [];
  let incomplete = false;
  const rows = await prisma.coachRecord.findMany({
    where: {
      userId: actor.userId,
      spaceId: actor.spaceId,
      date: { in: dates },
      kind: { in: kinds },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
  });
  const summaries = new Map(dates.map((date) => [date, emptySummary()]));
  const health = new Map(dates.map((date) => [date, [] as CoachPayload[]]));
  for (const row of rows) {
    const summary = summaries.get(row.date)!;
    const record = readableCoachEntry(row);
    if (record) entries.push(record);
    else incomplete = true;
    const entry = record?.entry;
    if (!entry && row.kind === "meal") summary.unreadableMeals = (summary.unreadableMeals ?? 0) + 1;
    if (entry && healthKinds.has(entry.kind)) health.get(row.date)!.push(entry);
    if (!entry && row.kind === "cardio" && summary.cardio) summary.cardio.incomplete = true;
    switch (entry?.kind) {
      case "meal": {
        summary.meals++;
        summary.macros ??= {
          protein: null,
          carbs: null,
          fat: null,
          partial: false,
          includesEstimates: false,
        };
        const estimated = entry.source === "text_estimate" || entry.source === "photo_estimate";
        for (const item of entry.items) {
          if (item.kcal === null) summary.unknownItems++;
          else {
            summary.knownItems++;
            summary.kcal += item.kcal;
            if (estimated) {
              summary.includesEstimates = true;
              summary.estimatedKcal = (summary.estimatedKcal ?? 0) + item.kcal;
            }
          }
          for (const key of ["protein", "carbs", "fat"] as const) {
            const grams = item[key];
            if (grams == null) summary.macros.partial = true;
            else {
              summary.macros[key] = (summary.macros[key] ?? 0) + grams;
              if (estimated) summary.macros.includesEstimates = true;
            }
          }
        }
        break;
      }
      case "workout":
        if (entry.status === "complete") summary.completedWorkouts++;
        break;
      case "cardio":
        summary.cardioMinutes += entry.minutes;
        if (summary.cardio) {
          summary.cardio.sessions++;
          if (entry.kilometers !== null) {
            summary.cardio.kilometers = (summary.cardio.kilometers ?? 0) + entry.kilometers;
            summary.cardio.longestKm = Math.max(summary.cardio.longestKm ?? 0, entry.kilometers);
          }
        }
        break;
    }
  }
  for (const [date, entries] of health)
    Object.assign(summaries.get(date)!, coachHealthDay(entries));
  return { summaries, entries, incomplete };
}

export function coachDatesThrough(through: string, days: number) {
  const day = new Date(`${through}T00:00:00Z`);
  const dates: string[] = [];
  for (let offset = 0; offset < days && day.getUTCFullYear() >= 0; offset++) {
    dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() - 1);
  }
  return dates;
}
