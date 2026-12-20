import type { CoachHealthMetric, CoachHealthValue, CoachPayload } from "@rakazo/contracts";
import { CoachDeviceSource, CoachHealthRecordId } from "@rakazo/contracts";

export type CoachHealthDay = {
  steps: number | null;
  stepSource: CoachDeviceSource | null;
  distanceMeters: number | null;
  activeKcal: number | null;
  sleepMinutes: number | null;
  restingHeartRate: number | null;
  weightKg: number | null;
  waistCm: number | null;
  bodyFatPercent: number | null;
  /** Set when the day has water entries: the typed drinks, or else the newest phone's total. */
  waterMl?: number;
  /** The phone each shown value came from; a manual value has none. */
  healthSources: Partial<Record<CoachHealthMetric, CoachDeviceSource>>;
};

/**
 * A day's device totals and body values from its entries, newest first. A phone's total is never
 * added to another phone's: the newest one counts. For sleep and body measurements the newest
 * manual value wins over anything imported, since an entry the user typed corrects the device.
 * Drinks typed in Coach add up and replace a phone's water total, which may hold the same drinks.
 */
export function coachHealthDay(entries: readonly CoachPayload[]): CoachHealthDay {
  const day: CoachHealthDay = {
    steps: null,
    stepSource: null,
    distanceMeters: null,
    activeKcal: null,
    sleepMinutes: null,
    restingHeartRate: null,
    weightKg: null,
    waistCm: null,
    bodyFatPercent: null,
    healthSources: {},
  };
  const take = (
    metric: CoachHealthMetric,
    key: "restingHeartRate" | "sleepMinutes" | "weightKg" | "waistCm" | "bodyFatPercent",
    value: number | null | undefined,
    source: CoachDeviceSource | undefined,
  ) => {
    if (value == null) return;
    const shown = day[key];
    const shownImported = metric in day.healthSources;
    if (shown === null || (shownImported && !source)) {
      day[key] = value;
      if (source) day.healthSources[metric] = source;
      else delete day.healthSources[metric];
    }
  };
  const water = coachCountedWater(entries.map((entry) => ({ entry })));
  if (water.length) {
    day.waterMl = water.reduce((total, { entry }) => total + entry.ml, 0);
    const source = water[0] && coachImportSource(water[0].entry);
    if (source) day.healthSources.hydration = source;
  }
  for (const entry of entries) {
    switch (entry.kind) {
      case "steps":
        if (day.steps === null) {
          day.steps = entry.steps;
          day.stepSource = entry.source;
          day.healthSources.steps = entry.source;
        }
        break;
      case "distance":
        if (day.distanceMeters === null) {
          day.distanceMeters = entry.meters;
          day.healthSources.distance = entry.source;
        }
        break;
      case "active_energy":
        if (day.activeKcal === null) {
          day.activeKcal = entry.kcal;
          day.healthSources.active_energy = entry.source;
        }
        break;
      case "recovery":
        take("resting_heart_rate", "restingHeartRate", entry.restingHeartRate, entry.source);
        break;
      case "sleep":
        take("sleep", "sleepMinutes", entry.minutes, entry.source);
        break;
      case "check_in":
        take("weight", "weightKg", entry.weightKg, entry.source);
        take("waist", "waistCm", entry.waistCm, entry.source);
        take("body_fat", "bodyFatPercent", entry.bodyFatPercent, entry.source);
        break;
    }
  }
  return day;
}

type WaterEntry = Extract<CoachPayload, { kind: "water" }>;

/**
 * The water entries a day counts, from one day's rows newest first: every drink typed in Coach,
 * or when there is none, the newest phone's total alone.
 */
export function coachCountedWater<Row extends { entry: CoachPayload }>(
  rows: readonly Row[],
): (Row & { entry: WaterEntry })[] {
  const water = rows.filter(
    (row): row is Row & { entry: WaterEntry } => row.entry.kind === "water",
  );
  const typed = water.filter(({ entry }) => !entry.source);
  return typed.length ? typed : water.slice(0, 1);
}

/** The phone an entry was imported from, or null for an entry made in Coach. */
export function coachImportSource(entry: CoachPayload): CoachDeviceSource | null {
  return CoachDeviceSource.safeParse("source" in entry ? entry.source : undefined).data ?? null;
}

function metricOf(recordId: string) {
  if (!CoachHealthRecordId.safeParse(recordId).success) return null;
  return recordId.slice(0, recordId.indexOf(":")) as CoachHealthMetric;
}

function importedValue(metric: CoachHealthMetric, entry: CoachPayload) {
  switch (entry.kind) {
    case "steps":
      return entry.steps;
    case "distance":
      return entry.meters;
    case "active_energy":
      return entry.kcal;
    case "sleep":
      return entry.minutes;
    case "cardio":
      return entry.minutes;
    case "water":
      return entry.ml;
    case "recovery":
      return entry.restingHeartRate;
    case "check_in":
      return metric === "weight"
        ? entry.weightKg
        : metric === "waist"
          ? (entry.waistCm ?? null)
          : (entry.bodyFatPercent ?? null);
    default:
      return null;
  }
}

/**
 * Every value imported for a day, one per metric and source; workouts add up to their minutes.
 * Records that are not imports are left out.
 */
export function coachHealthValues(
  records: readonly { recordId: string; entry: CoachPayload }[],
): CoachHealthValue[] {
  const values = new Map<string, CoachHealthValue>();
  for (const { recordId, entry } of records) {
    const metric = metricOf(recordId);
    const source = coachImportSource(entry);
    const value = metric && importedValue(metric, entry);
    if (!metric || !source || value == null) continue;
    const key = `${metric}:${source}`;
    const seen = values.get(key);
    if (seen && metric === "workouts") seen.value = Math.round((seen.value + value) * 10) / 10;
    else if (!seen) values.set(key, { metric, source, value });
  }
  return [...values.values()];
}

/**
 * Rows newest day first with, inside each day, a typed entry ahead of imported ones and otherwise
 * the order given: the order a day's single reading is picked in, so a correction is the one shown.
 */
export function coachTypedFirst<T extends { date: string; entry: CoachPayload }>(
  rows: readonly T[],
): T[] {
  const imported = (row: T) => Number(coachImportSource(row.entry) !== null);
  return [...rows].sort((a, b) => b.date.localeCompare(a.date) || imported(a) - imported(b));
}
