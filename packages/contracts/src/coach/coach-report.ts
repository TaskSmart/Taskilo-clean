import * as z from "zod";
import { CoachUnits } from "./coach-plan.js";

const date = z.iso.date();
const DAY_MS = 86_400_000;
export const COACH_REPORT_MAX_DAYS = 92;

export const CoachReportMetric = z.enum([
  "kcal",
  "protein",
  "workouts",
  "cardioMinutes",
  "steps",
  "weightKg",
  "waistCm",
  "bodyFatPercent",
  "waterMl",
  "sleepHours",
]);
export type CoachReportMetric = z.infer<typeof CoachReportMetric>;

const label = z.string().trim().min(1).max(80);

/** The report's words in the owner's language, chosen by the app that saved it. */
export const CoachReportLabels = z.object({
  metric: label,
  unit: z.string().trim().max(24),
  total: label,
  average: label,
  entries: label,
  date: label,
  entry: label,
  empty: label,
  /** Shown when some meals in the range have items with no value. */
  partial: label,
  /** Shown when some values in the range are estimates; reports saved before it have none. */
  estimated: label.optional(),
});
export type CoachReportLabels = z.infer<typeof CoachReportLabels>;

/** What a saved report shows. Kept with the owner's Coach records, never in the page itself. */
export const CoachReportSelector = z
  .object({
    pageId: z.string().min(1).max(120),
    metric: CoachReportMetric,
    from: date,
    through: date,
    labels: CoachReportLabels,
    /** The units its labels name; reports saved before units were chosen are metric. */
    units: CoachUnits.optional(),
  })
  .refine(
    ({ from, through }) => {
      const days = (Date.parse(through) - Date.parse(from)) / DAY_MS;
      return days >= 0 && days < COACH_REPORT_MAX_DAYS;
    },
    { message: "Choose a range of up to 92 days.", path: ["from"] },
  );
export type CoachReportSelector = z.infer<typeof CoachReportSelector>;

export const coachReportRecordId = (pageId: string) => `report:${pageId}`;

/** The source id a saved report's page reads; the server fills it for the owner at each read. */
export const COACH_REPORT_SOURCE_ID = "coach-report";

/** A day's value is null when nothing was recorded; a total is null for a metric that is not summed. */
export const CoachReportData = z.object({
  labels: CoachReportLabels,
  from: date,
  through: date,
  total: z.number().nullable(),
  average: z.number().nullable(),
  /** Every day of the range in order, so a gap stays a gap; partial when some items had no value. */
  days: z.array(
    z.object({
      date,
      value: z.number().nullable(),
      partial: z.boolean(),
      estimated: z.boolean(),
    }),
  ),
  /** The owner's Coach, which opens each entry; null when they can no longer open it. */
  botId: z.string().nullable(),
  /** The records behind each day's figure, newest first. */
  entries: z.array(
    z.object({
      id: z.string(),
      date,
      name: z.string(),
      value: z.number(),
      partial: z.boolean(),
      estimated: z.boolean(),
    }),
  ),
});
export type CoachReportData = z.infer<typeof CoachReportData>;

/** A saved report's data from a page's bound sources, when the page is one. */
export function coachReportFromSources(sources?: Record<string, unknown>) {
  const source = sources?.[COACH_REPORT_SOURCE_ID];
  return CoachReportData.safeParse(
    source && typeof source === "object" && "value" in source ? source.value : undefined,
  ).data;
}
