import type { CoachHealthMetric, CoachHealthReadings } from "@rakazo/contracts";
import { CoachHealthMetric as Metric, CoachHealthReadings as Readings } from "@rakazo/contracts";
import { coachDistinctWorkouts, coachSleepMinutes, coachSleepWindow } from "@rakazo/core";

/** What the native module answers for one day; a metric with nothing recorded is left out. */
export type NativeHealthDay = {
  denied?: string[];
  steps?: number;
  distanceMeters?: number;
  activeKcal?: number;
  weightKg?: number;
  bodyFatPercent?: number;
  waistCm?: number;
  waterMl?: number;
  restingHeartRate?: number;
  /** Asleep intervals as start and end pairs, flattened. */
  sleep?: number[];
  workouts?: {
    id: string;
    activity: string;
    startMs: number;
    endMs: number;
    minutes: number;
    meters?: number;
  }[];
};

type Field = Exclude<keyof CoachHealthReadings, "workouts" | "sleepMinutes">;
const fields: Partial<Record<CoachHealthMetric, Field>> = {
  steps: "steps",
  distance: "distanceMeters",
  active_energy: "activeKcal",
  weight: "weightKg",
  body_fat: "bodyFatPercent",
  waist: "waistCm",
  hydration: "waterMl",
  resting_heart_rate: "restingHeartRate",
};

/** A value the server would refuse, such as a body fat share recorded as zero, counts as none. */
function valid(field: Field, value: number | undefined) {
  if (value === undefined) return null;
  const rounded =
    field === "steps" || field === "waterMl" || field === "restingHeartRate"
      ? Math.round(value)
      : value;
  return Readings.shape[field].safeParse(rounded).data ?? null;
}

/**
 * The day's readings for the metrics asked, and those the phone refused. A refused metric is left
 * out of the readings; one read with nothing recorded is null.
 */
export function coachHealthReadings(
  day: NativeHealthDay,
  metrics: readonly CoachHealthMetric[],
  date: string,
  activityName: (activity: string) => string,
) {
  const denied = (day.denied ?? []).flatMap((metric) => Metric.safeParse(metric).data ?? []);
  const readings: CoachHealthReadings = {};
  for (const metric of metrics) {
    if (denied.includes(metric)) continue;
    const field = fields[metric];
    if (field) readings[field] = valid(field, day[field]);
    else if (metric === "sleep") {
      const pairs: [number, number][] = [];
      const flat = day.sleep ?? [];
      for (let index = 0; index + 1 < flat.length; index += 2)
        pairs.push([flat[index]!, flat[index + 1]!]);
      const { fromMs, untilMs } = coachSleepWindow(date);
      readings.sleepMinutes = coachSleepMinutes(pairs, fromMs, untilMs);
    } else if (metric === "workouts")
      readings.workouts = coachDistinctWorkouts(
        (day.workouts ?? []).filter(
          (workout) => /^[A-Za-z0-9._-]{1,80}$/.test(workout.id) && workout.minutes > 0,
        ),
      )
        .slice(0, 50)
        .map((workout) => ({
          id: workout.id,
          name: activityName(workout.activity),
          minutes: Math.min(1440, workout.minutes),
          kilometers: workout.meters === undefined ? null : Math.min(1000, workout.meters / 1000),
        }));
  }
  return { readings, denied };
}

/** The metrics turned on that were read and came back empty. */
export function coachHealthEmpty(readings: CoachHealthReadings) {
  const empty: CoachHealthMetric[] = [];
  for (const [metric, field] of Object.entries(fields) as [CoachHealthMetric, Field][])
    if (readings[field] === null) empty.push(metric);
  if (readings.sleepMinutes === null) empty.push("sleep");
  if (readings.workouts?.length === 0) empty.push("workouts");
  return empty;
}
