import type { CoachDeviceSource, CoachMeasurement, CoachPayload } from "@rakazo/contracts";
import { COACH_MEASUREMENT_FIELDS, CoachMeasurement as Measurements } from "@rakazo/contracts";

export type CoachTrendPoint = { date: string; value: number; source: CoachDeviceSource | null };

/**
 * Each measurement's value per day, oldest first, from check-ins given newest first. On a day
 * with both, the newest typed value wins over anything imported, as Today counts it.
 */
export function coachMeasurementTrends(
  records: readonly { date: string; entry: CoachPayload }[],
): { measurement: CoachMeasurement; points: CoachTrendPoint[] }[] {
  return Measurements.options.flatMap((measurement) => {
    const field = COACH_MEASUREMENT_FIELDS[measurement];
    const byDate = new Map<string, CoachTrendPoint>();
    for (const { date, entry } of records) {
      if (entry.kind !== "check_in") continue;
      const value = entry[field] ?? null;
      if (value === null) continue;
      const shown = byDate.get(date);
      if (!shown || (shown.source && !entry.source))
        byDate.set(date, { date, value, source: entry.source ?? null });
    }
    const points = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    return points.length ? [{ measurement, points }] : [];
  });
}

/** The latest value and how far it moved since the first one in the range. */
export function coachTrendChange(points: readonly CoachTrendPoint[]) {
  const first = points[0];
  const latest = points.at(-1);
  if (!first || !latest) return null;
  return {
    latest,
    change: points.length > 1 ? Math.round((latest.value - first.value) * 10) / 10 : null,
  };
}
