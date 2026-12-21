import * as z from "zod";
import { CoachWaterEntry } from "./coach-wellness.js";

const title = z.string().trim().min(1).max(120);
const identifier = z.string().min(1).max(120);
const date = z.iso.date();
const quantity = z.number().min(0).max(100_000);
/** A local wall-clock time, HH:MM, read in the account's time zone on the record's date. */
export const CoachClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const mealItem = z.object({
  name: title,
  portion: z.string().trim().max(120),
  kcal: quantity.nullable(),
  protein: quantity.nullable(),
  carbs: quantity.nullable(),
  fat: quantity.nullable(),
});

/** A product barcode as printed: EAN-8, UPC-A, EAN-13 or GTIN-14 digits. */
export const CoachBarcode = z.string().regex(/^\d{8,14}$/);

export const CoachMealEstimate = z.object({ name: title, items: z.array(mealItem).min(1).max(30) });
export const CoachWorkoutEntry = z
  .object({
    kind: z.literal("workout"),
    name: title,
    status: z.enum(["in_progress", "complete"]),
    minutes: z.number().positive().max(1440).optional(),
    bodyWeightKg: z.number().positive().max(1000).optional(),
    activity: z.enum(["strength", "bodyweight", "circuit", "vigorous"]).optional(),
    restUntil: z.number().int().nonnegative().max(8_640_000_000_000_000).optional(),
    trainingPlan: z
      .object({
        name: title,
        revision: z.number().int().positive(),
        day: title,
        dayIndex: z.number().int().min(0).max(6),
      })
      .optional(),
    sets: z
      .array(
        z
          .object({
            exerciseId: identifier,
            exerciseName: title,
            reps: z.number().int().min(0).max(500),
            kg: quantity.nullable(),
            done: z.boolean(),
            plannedReps: z.number().int().min(1).max(500).optional(),
            restSeconds: z.number().int().min(0).max(900).optional(),
            /** Left out of records, load suggestions and volume. */
            warmup: z.boolean().optional(),
            /** How many more reps the set had left: the effort it took. */
            repsInReserve: z.number().int().min(0).max(10).nullable().optional(),
            /** How long a timed set was held or worked, in seconds; a timed set counts this instead of reps. */
            seconds: z.number().int().min(1).max(3600).optional(),
            /** The time a timed set aims for, in seconds. */
            plannedSeconds: z.number().int().min(1).max(3600).optional(),
          })
          .refine(
            (set) => !set.done || set.reps > 0 || set.seconds !== undefined,
            "A completed set needs actual reps or time.",
          ),
      )
      .min(1)
      .max(600),
  })
  .refine(
    (entry) => entry.status === "in_progress" || entry.sets.some((set) => set.done),
    "Complete at least one set.",
  );

export const CoachMealEntry = z.object({
  kind: z.literal("meal"),
  name: title,
  /** `foodId`: the saved food whose values the item holds, until they are edited. */
  items: z
    .array(mealItem.extend({ foodId: identifier.optional() }))
    .min(1)
    .max(30),
  source: z.enum(["manual", "text_estimate", "photo_estimate", "imported"]),
  /** When it was eaten. Entries saved before this existed have none and are never given one. */
  time: CoachClockTime.optional(),
  plannedMealId: z.uuid().optional(),
});

export const CoachServingCount = z.number().min(0.25).max(100);
export const CoachRecipeEntry = CoachMealEstimate.extend({
  kind: z.literal("recipe"),
  servings: CoachServingCount,
  instructions: z.string().trim().max(2000),
});

/** A recipe Coach drafts in chat; the user reviews it before it is saved. */
export const CoachRecipeDraft = CoachMealEstimate.extend({
  servings: CoachServingCount,
  instructions: z.string().trim().max(2000),
});

/** Meals for chosen dates, each from a drafted recipe, saved as planned meals once confirmed. */
export const CoachMenuDraft = z.object({
  name: title,
  meals: z
    .array(z.object({ date, recipe: CoachRecipeDraft, servings: CoachServingCount }))
    .min(1)
    .max(21),
});

export const CoachLogEntry = z.union([
  CoachMealEntry,
  CoachWorkoutEntry,
  CoachRecipeEntry,
  CoachWaterEntry,
]);

export const CoachPlannedMealEntry = CoachMealEstimate.extend({
  kind: z.literal("planned_meal"),
  recipeId: z.uuid(),
  recipeServings: CoachServingCount,
  servings: CoachServingCount,
  prepared: z.boolean(),
  instructions: z.string().trim().max(2000).optional(),
  loggedMealId: z.uuid().optional(),
});

export const CoachWaterDraft = z.object({
  date: date.optional(),
  ml: CoachWaterEntry.shape.ml.max(5000),
});

export const CoachMealDraft = CoachMealEstimate.extend({
  date: date.optional(),
  time: CoachClockTime.optional(),
});
export const CoachWorkoutDraft = z.object({
  date: date.optional(),
  name: title,
  sets: z
    .array(
      z.object({
        exerciseName: title,
        reps: z.number().int().min(1).max(500),
        kg: quantity.nullable(),
      }),
    )
    .min(1)
    .max(100),
});

export const CoachLogProposal = z.discriminatedUnion("kind", [
  CoachWaterDraft.extend({ kind: z.literal("water") }),
  CoachMealDraft.extend({ kind: z.literal("meal") }),
  CoachWorkoutDraft.extend({ kind: z.literal("workout") }),
  CoachRecipeDraft.extend({ kind: z.literal("recipe") }),
  CoachMenuDraft.extend({ kind: z.literal("menu") }),
]);

/** The confirmed record and its exact revision, written by the server when a chat draft saves. */
export const CoachDraftSaved = z.object({
  status: z.literal("saved"),
  recordId: identifier,
  revision: z.number().int().positive(),
  /** The stored row this saved, so a record deleted and created again is not mistaken for it. */
  rowId: z.string().min(1).max(64).optional(),
  date,
  at: z.iso.datetime(),
});
export const CoachDraftCancelled = z.object({
  status: z.literal("cancelled"),
  at: z.iso.datetime(),
});

/** What became of a chat draft. */
export const CoachDraftOutcome = z.discriminatedUnion("status", [
  CoachDraftSaved,
  CoachDraftCancelled,
]);
export type CoachDraftOutcome = z.infer<typeof CoachDraftOutcome>;

/** A chat draft can be confirmed for this long after Coach proposed it. */
export const COACH_DRAFT_TTL_MS = 7 * 24 * 60 * 60_000;

/** `superseded`: the record this draft saved has moved on to a later revision or another plan. */
export const CoachDraftStatus = z.enum([
  "open",
  "saved",
  "superseded",
  "cancelled",
  "expired",
  "removed",
]);
export type CoachDraftStatus = z.infer<typeof CoachDraftStatus>;

export const CoachLogBlock = z.object({
  kind: z.literal("coach_log"),
  id: z.uuid(),
  proposal: CoachLogProposal,
  outcome: CoachDraftOutcome.optional(),
});

export const CoachLogReview = z.object({
  id: identifier,
  date: date.optional(),
  revision: z.number().int().min(0),
  entry: CoachLogEntry,
  status: CoachDraftStatus,
});
