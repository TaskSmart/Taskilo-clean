import type {
  CoachDeviceSource,
  CoachHealthMetric,
  CoachHealthReadings,
  CoachHealthWorkout,
  CoachPayload,
} from "@rakazo/contracts";

/**
 * The record an imported value lives in: one per metric, source and day, or per workout sample.
 * Importing again replaces it, so a retry or a second tap never adds another.
 */
export function coachHealthRecordId(
  metric: CoachHealthMetric,
  source: CoachDeviceSource,
  dayOrSample: string,
) {
  return `${coachHealthRecordPrefix(metric, source)}${dayOrSample}`;
}

/** What every record a metric imported from a source starts with. */
export function coachHealthRecordPrefix(metric: CoachHealthMetric, source: CoachDeviceSource) {
  return `${metric}:${source}:`;
}

export type CoachHealthRecord = {
  recordId: string;
  metric: CoachHealthMetric;
  entry: CoachPayload;
};

// Keep a positive sample below the normal precision valid for storage.
const tenth = (value: number) => Math.round(value * 10) / 10 || value;
const hundredth = (value: number) => Math.round(value * 100) / 100 || value;

/** The records a day's readings become, for the metrics the user turned on and nothing else. */
export function coachHealthRecords(
  readings: CoachHealthReadings,
  source: CoachDeviceSource,
  date: string,
  enabled: ReadonlySet<CoachHealthMetric>,
): CoachHealthRecord[] {
  const records: CoachHealthRecord[] = [];
  const day = (metric: CoachHealthMetric, entry: CoachPayload) => {
    if (enabled.has(metric))
      records.push({ recordId: coachHealthRecordId(metric, source, date), metric, entry });
  };
  const measurement = { weightKg: null, waistCm: null, bodyFatPercent: null, notes: "", source };
  const { steps, distanceMeters, activeKcal, sleepMinutes, weightKg, bodyFatPercent, waistCm } =
    readings;
  if (steps != null) day("steps", { kind: "steps", steps, source });
  if (distanceMeters != null)
    day("distance", { kind: "distance", meters: Math.round(distanceMeters), source });
  if (activeKcal != null)
    day("active_energy", { kind: "active_energy", kcal: Math.round(activeKcal), source });
  if (sleepMinutes)
    day("sleep", { kind: "sleep", minutes: sleepMinutes, quality: null, notes: "", source });
  if (weightKg != null)
    day("weight", { kind: "check_in", ...measurement, weightKg: hundredth(weightKg) });
  if (bodyFatPercent != null)
    day("body_fat", { kind: "check_in", ...measurement, bodyFatPercent: tenth(bodyFatPercent) });
  if (waistCm != null) day("waist", { kind: "check_in", ...measurement, waistCm: tenth(waistCm) });
  if (readings.waterMl) day("hydration", { kind: "water", ml: readings.waterMl, source });
  if (readings.restingHeartRate != null)
    day("resting_heart_rate", {
      kind: "recovery",
      energy: null,
      soreness: null,
      stress: null,
      restingHeartRate: readings.restingHeartRate,
      notes: "",
      source,
    });
  if (enabled.has("workouts")) {
    const samples = new Map(readings.workouts?.map((workout) => [workout.id, workout]));
    for (const workout of samples.values())
      records.push({
        recordId: coachHealthRecordId("workouts", source, workout.id),
        metric: "workouts",
        entry: {
          kind: "cardio",
          name: workout.name,
          minutes: tenth(workout.minutes),
          kilometers: workout.kilometers === null ? null : hundredth(workout.kilometers),
          intervals: [],
          notes: "",
          source,
        },
      });
  }
  return records;
}

/**
 * Whether an imported workout is the session a cardio entry already logged on the same day. A
 * logged entry has no start time, so durations within 10 percent or five minutes count as one.
 */
export function coachWorkoutMatches(importedMinutes: number, loggedMinutes: number) {
  return Math.abs(importedMinutes - loggedMinutes) <= Math.max(5, loggedMinutes * 0.1);
}

/**
 * The workouts to import and how many were left out. Each logged cardio entry, given by its
 * minutes, stands for one session at most, so two workouts never fold into one entry.
 */
export function coachUnloggedWorkouts<Workout extends Pick<CoachHealthWorkout, "minutes">>(
  workouts: readonly Workout[],
  loggedMinutes: readonly number[],
) {
  const unused = [...loggedMinutes];
  const kept: Workout[] = [];
  for (const workout of workouts) {
    const match = unused.findIndex((logged) => coachWorkoutMatches(workout.minutes, logged));
    if (match === -1) kept.push(workout);
    else unused.splice(match, 1);
  }
  return { kept, matched: workouts.length - kept.length };
}

export type CoachHealthSample = { startMs: number; endMs: number };

/**
 * The workouts with copies dropped: two apps often record one session, so samples that overlap by
 * more than half of the shorter one are one workout, and the longer sample stands for it.
 */
export function coachDistinctWorkouts<Sample extends CoachHealthSample>(
  samples: readonly Sample[],
) {
  const longestFirst = [...samples].sort(
    (a, b) => b.endMs - b.startMs - (a.endMs - a.startMs) || a.startMs - b.startMs,
  );
  const kept: Sample[] = [];
  for (const sample of longestFirst) {
    const copy = kept.some((other) => {
      const overlap = Math.min(sample.endMs, other.endMs) - Math.max(sample.startMs, other.startMs);
      return overlap > (sample.endMs - sample.startMs) / 2;
    });
    if (!copy) kept.push(sample);
  }
  return kept.sort((a, b) => a.startMs - b.startMs);
}

/** The night a date's sleep is read from: noon the day before until noon on the date, local time. */
export function coachSleepWindow(date: string) {
  const until = new Date(`${date}T12:00:00`);
  const from = new Date(until);
  from.setDate(from.getDate() - 1);
  return { fromMs: from.getTime(), untilMs: until.getTime() };
}

/**
 * Minutes asleep inside the window. Phones and watches both record a night, so overlapping
 * intervals count once. Null when nothing was recorded.
 */
export function coachSleepMinutes(
  intervals: readonly (readonly [number, number])[],
  fromMs: number,
  untilMs: number,
) {
  const clipped = intervals
    .map(([start, end]) => [Math.max(start, fromMs), Math.min(end, untilMs)] as const)
    .filter(([start, end]) => end > start)
    .sort((a, b) => a[0] - b[0]);
  if (!clipped.length) return null;
  let asleepMs = 0;
  let [start, end] = clipped[0]!;
  for (const [nextStart, nextEnd] of clipped.slice(1)) {
    if (nextStart > end) {
      asleepMs += end - start;
      start = nextStart;
    }
    end = Math.max(end, nextEnd);
  }
  asleepMs += end - start;
  return Math.min(1440, Math.round(asleepMs / 60_000));
}
