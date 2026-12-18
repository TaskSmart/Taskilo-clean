import { oc } from "@orpc/contract";
import * as z from "zod";

const note = z.string().trim().max(2000);
const date = z.iso.date();
const identifier = z.string().min(1).max(120);

/** The phone platform a health value was read from. */
export const CoachDeviceSource = z.enum(["ios", "android"]);
export type CoachDeviceSource = z.infer<typeof CoachDeviceSource>;

/** A measurement a phone health store can supply, each with its own consent. */
export const CoachHealthMetric = z.enum([
  "steps",
  "distance",
  "active_energy",
  "workouts",
  "sleep",
  "weight",
  "body_fat",
  "waist",
  "hydration",
  "resting_heart_rate",
]);
export type CoachHealthMetric = z.infer<typeof CoachHealthMetric>;

/** What each platform's health store can supply. Health Connect has no waist measurement. */
export const COACH_HEALTH_METRICS: Record<CoachDeviceSource, readonly CoachHealthMetric[]> = {
  ios: CoachHealthMetric.options,
  android: CoachHealthMetric.options.filter((metric) => metric !== "waist"),
};

/**
 * An imported value's record id: one per metric, source and day, or per workout sample. Imports
 * replace the record with the same id, so a retry never adds a second one.
 */
export const CoachHealthRecordId = z
  .string()
  .regex(
    /^(?:(?:steps|distance|active_energy|sleep|weight|body_fat|waist|hydration|resting_heart_rate):(?:ios|android):\d{4}-\d{2}-\d{2}|workouts:(?:ios|android):[A-Za-z0-9._-]{1,80})$/,
  );

/** What a hydration entry was. Every drink counts toward the day's water goal. */
export const CoachDrink = z.enum(["water", "tea", "coffee", "milk", "juice", "sports", "other"]);
export type CoachDrink = z.infer<typeof CoachDrink>;

export const CoachWaterEntry = z
  .object({
    kind: z.literal("water"),
    /** One drink, or for an import the phone's total for the day. */
    ml: z.number().int().min(1).max(20_000),
    /** Left out for plain water, which older entries are. */
    drink: CoachDrink.optional(),
    /** The phone health store whose day total this is; drinks logged in Coach have none. */
    source: CoachDeviceSource.optional(),
  })
  .refine((entry) => entry.source !== undefined || entry.ml <= 5000, {
    message: "Enter at most 5000 ml for one drink.",
    path: ["ml"],
  });

export const CoachSleepEntry = z.object({
  kind: z.literal("sleep"),
  minutes: z.number().int().min(0).max(1440),
  quality: z.number().int().min(1).max(5).nullable(),
  notes: note,
  /** The phone health store it was imported from; manual entries have none. */
  source: CoachDeviceSource.optional(),
});

const circumference = z.number().positive().max(400).nullable().optional();

export const CoachCheckInEntry = z
  .object({
    kind: z.literal("check_in"),
    weightKg: z.number().positive().max(1000).nullable(),
    waistCm: circumference,
    bodyFatPercent: z.number().min(1).max(80).nullable().optional(),
    hipCm: circumference,
    chestCm: circumference,
    armCm: circumference,
    thighCm: circumference,
    neckCm: circumference,
    notes: note,
    /** The phone health store it was imported from; manual entries have none. */
    source: CoachDeviceSource.optional(),
  })
  .refine(
    (entry) =>
      entry.weightKg !== null ||
      COACH_CHECK_IN_FIELDS.some((field) => (entry[field] ?? null) !== null) ||
      entry.notes.length > 0,
    "Enter a measurement or a note.",
  );

/** A body measurement Coach tracks over time, from check-ins typed or imported. */
export const CoachMeasurement = z.enum([
  "weight",
  "body_fat",
  "waist",
  "hip",
  "chest",
  "arm",
  "thigh",
  "neck",
]);
export type CoachMeasurement = z.infer<typeof CoachMeasurement>;

/** The check-in field each measurement is stored in. */
export const COACH_MEASUREMENT_FIELDS = {
  weight: "weightKg",
  body_fat: "bodyFatPercent",
  waist: "waistCm",
  hip: "hipCm",
  chest: "chestCm",
  arm: "armCm",
  thigh: "thighCm",
  neck: "neckCm",
} as const satisfies Record<CoachMeasurement, string>;

const COACH_CHECK_IN_FIELDS = [
  "waistCm",
  "bodyFatPercent",
  "hipCm",
  "chestCm",
  "armCm",
  "thighCm",
  "neckCm",
] as const;

/** A morning recovery log: how rested the body feels, rated 1 (low) to 5 (high). */
export const CoachRecoveryEntry = z
  .object({
    kind: z.literal("recovery"),
    energy: z.number().int().min(1).max(5).nullable(),
    soreness: z.number().int().min(1).max(5).nullable(),
    stress: z.number().int().min(1).max(5).nullable(),
    restingHeartRate: z.number().int().min(25).max(220).nullable(),
    notes: note,
    /** The phone health store its resting heart rate came from; manual entries have none. */
    source: CoachDeviceSource.optional(),
  })
  .refine(
    (entry) =>
      [entry.energy, entry.soreness, entry.stress, entry.restingHeartRate].some(
        (value) => value !== null,
      ) || entry.notes.length > 0,
    "Enter a rating or a note.",
  );

export const CoachStepsEntry = z.object({
  kind: z.literal("steps"),
  steps: z.number().int().min(0).max(500_000),
  source: CoachDeviceSource,
});

/** A day's distance moved, as the phone health store totals it. */
export const CoachDistanceEntry = z.object({
  kind: z.literal("distance"),
  meters: z.number().int().min(0).max(1_000_000),
  source: CoachDeviceSource,
});

/** A day's active energy burned, as the phone health store totals it. */
export const CoachActiveEnergyEntry = z.object({
  kind: z.literal("active_energy"),
  kcal: z.number().int().min(0).max(20_000),
  source: CoachDeviceSource,
});

/** Wellness and device health record kinds; each joins the shared Coach record union. */
export const COACH_WELLNESS_PAYLOADS = [
  CoachWaterEntry,
  CoachSleepEntry,
  CoachCheckInEntry,
  CoachStepsEntry,
  CoachDistanceEntry,
  CoachActiveEnergyEntry,
  CoachRecoveryEntry,
] as const;

export const CoachHealthWorkout = z.object({
  /** The health store's own id for the sample, stable across reads. */
  id: z.string().regex(/^[A-Za-z0-9._-]{1,80}$/),
  /** The activity's name, written on the phone in the user's language. */
  name: z.string().trim().min(1).max(120),
  minutes: z.number().positive().max(1440),
  kilometers: z.number().min(0).max(1000).nullable(),
});
export type CoachHealthWorkout = z.infer<typeof CoachHealthWorkout>;

/**
 * One day's values read from the phone. A metric left out was not read; null means it was read
 * and the store had nothing for the day, which on iOS is also what a denied read looks like.
 */
export const CoachHealthReadings = z.object({
  steps: z.number().int().min(0).max(500_000).nullable().optional(),
  distanceMeters: z.number().min(0).max(1_000_000).nullable().optional(),
  activeKcal: z.number().min(0).max(20_000).nullable().optional(),
  sleepMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  weightKg: z.number().positive().max(1000).nullable().optional(),
  bodyFatPercent: z.number().min(1).max(80).nullable().optional(),
  waistCm: z.number().positive().max(400).nullable().optional(),
  waterMl: z.number().int().min(0).max(20_000).nullable().optional(),
  restingHeartRate: z.number().int().min(25).max(220).nullable().optional(),
  workouts: z.array(CoachHealthWorkout).max(50).nullable().optional(),
});
export type CoachHealthReadings = z.infer<typeof CoachHealthReadings>;

const context = z.object({ botId: identifier, source: CoachDeviceSource });

/** One imported value on a day, for the views that list device data by source. */
export const CoachHealthValue = z.object({
  metric: CoachHealthMetric,
  source: CoachDeviceSource,
  value: z.number().nonnegative(),
});
export type CoachHealthValue = z.infer<typeof CoachHealthValue>;

/** Device health procedures, served under `coach.health`. */
export const coachHealthRpc = {
  /**
   * Saves the day's values the phone read for the metrics the user turned on there, replacing
   * earlier imports of the same day. Only the user's own tap or enabled sync calls this; the model
   * never does.
   */
  import: oc
    .input(
      context.extend({
        date,
        readings: CoachHealthReadings,
      }),
    )
    .output(
      z.object({
        saved: z.number().int().nonnegative(),
        unchanged: z.number().int().nonnegative(),
        /** Workouts left out because a matching one was already logged that day. */
        matched: z.number().int().nonnegative(),
      }),
    ),
  /** Deletes every value imported for a metric from this source. */
  forget: oc
    .input(context.extend({ metric: CoachHealthMetric }))
    .output(z.object({ removed: z.number().int().nonnegative() })),
  /**
   * Each body measurement's value per day over the range, oldest first. A typed value wins over an
   * imported one on the same day; an imported one names its phone.
   */
  trends: oc
    .input(
      z.object({ botId: identifier, through: date, days: z.literal([30, 90, 365]).default(90) }),
    )
    .output(
      z.object({
        measurements: z.array(
          z.object({
            measurement: CoachMeasurement,
            points: z.array(
              z.object({ date, value: z.number(), source: CoachDeviceSource.nullable() }),
            ),
          }),
        ),
      }),
    ),
  /** The values imported for a day, from every source. */
  day: oc
    .input(z.object({ botId: identifier, date }))
    .output(z.object({ values: z.array(CoachHealthValue) })),
};
