import type {
  Actor,
  CoachKind,
  CoachReportData,
  CoachReportMetric,
  RpcInput,
} from "@rakazo/contracts";
import {
  COACH_REPORT_SOURCE_ID,
  CoachPayload,
  CoachReportSelector,
  coachReportRecordId,
} from "@rakazo/contracts";
import { ClientError, coachTypedFirst, shownLength, shownWeight } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  JsonColumnMismatchError,
  loadSpaceContentKeys,
  openableCoachBot,
  readJsonColumn,
  reportJsonColumnOnce,
  signalPageUsers,
} from "@rakazo/db";
import { pageViewerCode } from "@rakazo/page-kit/compile";
import { summarizeDates } from "./records.js";
import { COACH_REPORT_PAGE_SOURCE } from "./report-page.js";

const REPORT_CODE = pageViewerCode(COACH_REPORT_PAGE_SOURCE);
const DAY_MS = 86_400_000;

const metricKinds: Record<CoachReportMetric, CoachKind> = {
  kcal: "meal",
  protein: "meal",
  workouts: "workout",
  cardioMinutes: "cardio",
  steps: "steps",
  weightKg: "check_in",
  waistCm: "check_in",
  bodyFatPercent: "check_in",
  waterMl: "water",
  sleepHours: "sleep",
};

/** Metrics a day holds one reading of, the newest, as Today and Progress show it. */
const oneReadingADay = new Set<CoachReportMetric>([
  "steps",
  "weightKg",
  "waistCm",
  "bodyFatPercent",
  "sleepHours",
]);

const hours = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

type Summary = Awaited<ReturnType<typeof summarizeDates>> extends Map<string, infer S> ? S : never;

function owner(actor: Actor) {
  return { spaceId: actor.spaceId, userId: actor.userId };
}

/** The day's figure from the same summary Today and Progress read; null when nothing counts. */
function dayValue(metric: CoachReportMetric, day: Summary) {
  const exact = { partial: false, estimated: false };
  switch (metric) {
    case "kcal":
      return {
        value: day.knownItems ? day.kcal : null,
        partial: day.unknownItems > 0,
        estimated: Boolean(day.includesEstimates),
      };
    case "protein":
      return {
        value: day.macros?.protein ?? null,
        partial: day.macros?.partial ?? false,
        estimated: day.macros?.includesEstimates ?? false,
      };
    case "workouts":
      return { value: day.completedWorkouts || null, ...exact };
    case "cardioMinutes":
      return { value: day.cardioMinutes || null, ...exact };
    case "steps":
      return { value: day.steps, ...exact };
    case "weightKg":
      return { value: day.weightKg, ...exact };
    case "waistCm":
      return { value: day.waistCm ?? null, ...exact };
    case "bodyFatPercent":
      return { value: day.bodyFatPercent ?? null, ...exact };
    case "waterMl":
      return { value: day.waterMl || null, ...exact };
    case "sleepHours":
      return { value: day.sleepMinutes == null ? null : hours(day.sleepMinutes), ...exact };
  }
}

function knownSum(values: (number | null | undefined)[], estimated: boolean) {
  const known = values.filter((value) => typeof value === "number");
  return {
    value: known.length ? known.reduce((a, b) => a + b, 0) : null,
    partial: known.length < values.length,
    estimated,
  };
}

const exactly = (value: number) => ({ value, partial: false, estimated: false });

/** What one record adds to its day's figure. */
function contribution(metric: CoachReportMetric, entry: CoachPayload) {
  switch (metric) {
    case "kcal":
    case "protein":
      return entry.kind === "meal"
        ? knownSum(
            entry.items.map((item) => (metric === "kcal" ? item.kcal : item.protein)),
            entry.source === "text_estimate" || entry.source === "photo_estimate",
          )
        : null;
    case "workouts":
      return entry.kind === "workout" && entry.status === "complete" ? exactly(1) : null;
    case "cardioMinutes":
      return entry.kind === "cardio" && entry.minutes > 0 ? exactly(entry.minutes) : null;
    case "steps":
      return entry.kind === "steps" ? exactly(entry.steps) : null;
    case "weightKg":
      return entry.kind === "check_in" && entry.weightKg !== null ? exactly(entry.weightKg) : null;
    case "waistCm":
      return entry.kind === "check_in" && entry.waistCm != null ? exactly(entry.waistCm) : null;
    case "bodyFatPercent":
      return entry.kind === "check_in" && entry.bodyFatPercent != null
        ? exactly(entry.bodyFatPercent)
        : null;
    case "waterMl":
      return entry.kind === "water" ? exactly(entry.ml) : null;
    case "sleepHours":
      return entry.kind === "sleep" ? exactly(hours(entry.minutes)) : null;
  }
}

function entryName(entry: CoachPayload, fallback: string) {
  return "name" in entry && typeof entry.name === "string" ? entry.name : fallback;
}

function datesThrough(from: string, through: string) {
  const dates: string[] = [];
  for (let time = Date.parse(from); time <= Date.parse(through); time += DAY_MS)
    dates.push(new Date(time).toISOString().slice(0, 10));
  return dates;
}

async function reportData(
  prisma: PrismaClient,
  actor: Actor,
  selector: CoachReportSelector,
): Promise<Omit<CoachReportData, "botId">> {
  const { metric, from, through, labels, units = "metric" } = selector;
  const shown = (value: number) =>
    metric === "weightKg"
      ? shownWeight(value, units)
      : metric === "waistCm"
        ? shownLength(value, units)
        : value;
  const dates = datesThrough(from, through);
  const [summaries, rows] = await Promise.all([
    summarizeDates(prisma, actor, dates),
    // Newest first within a day, the order the daily summary reads them in.
    prisma.coachRecord.findMany({
      where: { ...owner(actor), kind: metricKinds[metric], date: { gte: from, lte: through } },
      orderBy: [{ date: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    }),
  ]);
  const days = dates.map((date) => {
    const day = dayValue(metric, summaries.get(date)!);
    return { date, ...day, value: day.value === null ? null : shown(day.value) };
  });
  const counted = new Set<string>();
  const entries: CoachReportData["entries"] = [];
  const readable = rows.flatMap((row) => {
    try {
      const entry = readJsonColumn(
        CoachPayload,
        row.content,
        { table: "CoachRecord", column: "content", id: row.id },
        "reject",
      );
      return [{ row, date: row.date, entry }];
    } catch (error) {
      if (!(error instanceof JsonColumnMismatchError)) throw error;
      reportJsonColumnOnce("A Coach entry cannot be read", error.row);
      return [];
    }
  });
  // A typed correction is the day's one reading, as on Today, even when an import is newer.
  for (const { row, entry } of oneReadingADay.has(metric) ? coachTypedFirst(readable) : readable) {
    if (oneReadingADay.has(metric) && counted.has(row.date)) continue;
    const added = contribution(metric, entry);
    if (added?.value == null) continue;
    counted.add(row.date);
    entries.push({
      id: row.recordId,
      date: row.date,
      name: entryName(entry, labels.metric),
      value: shown(added.value),
      partial: added.partial,
      estimated: added.estimated,
    });
  }
  const recorded = days.flatMap(({ value }) => (value === null ? [] : [value]));
  const sum = recorded.reduce((total, value) => total + value, 0);
  return {
    labels,
    from,
    through,
    total: recorded.length && !oneReadingADay.has(metric) ? sum : null,
    average: recorded.length ? sum / recorded.length : null,
    days,
    entries,
  };
}

/** The values a saved report's page shows, read for its owner; nothing for any other page. */
export async function readCoachReportSources(prisma: PrismaClient, actor: Actor, pageId: string) {
  const row = await prisma.coachRecord.findUnique({
    where: {
      spaceId_userId_recordId: { ...owner(actor), recordId: coachReportRecordId(pageId) },
    },
  });
  if (!row) return undefined;
  const selector = readJsonColumn(
    CoachReportSelector,
    row.content,
    { table: "CoachRecord", column: "content", id: row.id },
    "reject",
  );
  if (selector.pageId !== pageId) return undefined;
  const [data, botId] = await Promise.all([
    reportData(prisma, actor, selector),
    openableCoachBot(prisma, actor),
  ]);
  return { [COACH_REPORT_SOURCE_ID]: { value: { ...data, botId } } };
}

export async function saveCoachReport(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  actor: Actor,
  { title, metric, from, through, labels, units }: RpcInput<"coach/saveReport">,
) {
  const checked = CoachReportSelector.safeParse({
    pageId: "new",
    metric,
    from,
    through,
    labels,
    units,
  });
  if (!checked.success)
    throw new ClientError("BAD_REQUEST", checked.error.issues[0]?.message ?? "Check the report.");
  await loadSpaceContentKeys(deps.prisma, actor.spaceId);
  const pageId = await deps.prisma.$transaction(async (tx) => {
    const page = await tx.page.create({
      data: {
        ...owner(actor),
        title,
        ownerOnly: true,
      },
      // The encryption layer needs the uncommitted parent to seal its first version.
      select: { id: true, spaceId: true, userId: true },
    });
    await tx.pageVersion.create({
      data: {
        pageId: page.id,
        version: 1,
        title,
        source: COACH_REPORT_PAGE_SOURCE,
        code: REPORT_CODE,
      },
    });
    await tx.coachRecord.create({
      data: {
        ...owner(actor),
        recordId: coachReportRecordId(page.id),
        kind: "report",
        date: through,
        content: { ...checked.data, pageId: page.id },
      },
    });
    return page.id;
  });
  await signalPageUsers(deps.events, [actor.userId]);
  return { pageId };
}
