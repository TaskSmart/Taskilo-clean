import { oc } from "@orpc/contract";
import * as z from "zod";
import { CoachActivityTarget } from "./coach-activity.js";
import { CoachImportFile, CoachImportKind, CoachImportPreview } from "./coach-import.js";
import { CoachMapLookup, CoachMapResult } from "./coach-location.js";
import {
  CoachBarcode,
  CoachDraftStatus,
  CoachLogReview,
  CoachMealEntry,
  CoachMealEstimate,
  CoachPlannedMealEntry,
  CoachRecipeDraft,
  CoachRecipeEntry,
  CoachWorkoutEntry,
} from "./coach-log.js";
import { COACH_NUTRITION_PAYLOADS, coachNutritionRpc } from "./coach-nutrition.js";
import {
  CoachPlanPreferences,
  CoachPlanReview,
  CoachPreferenceRecord,
  CoachPreferences,
  CoachTrainingPlan,
  CoachUnits,
} from "./coach-plan.js";
import { CoachReminderChoices, CoachReminderSettings } from "./coach-reminder.js";
import { CoachReportLabels, CoachReportMetric } from "./coach-report.js";
import { CoachRoute } from "./coach-route.js";
import { COACH_TRAINING_PAYLOADS, coachTrainingRpc } from "./coach-training.js";
import {
  COACH_WELLNESS_PAYLOADS,
  CoachDeviceSource,
  CoachHealthMetric,
  CoachHealthRecordId,
  coachHealthRpc,
} from "./coach-wellness.js";

const title = z.string().trim().min(1).max(120);
const note = z.string().trim().max(2000);
const identifier = z.string().min(1).max(120);
const date = z.iso.date();
const quantity = z.number().min(0).max(100_000);
export const COACH_PHOTO_MAX_BASE64 = 950_000;
export const CoachIngredientScan = z.object({ ingredients: z.array(title).max(40) });
export const CoachGeneratedRecipe = CoachRecipeDraft.extend({
  instructions: z.string().trim().min(1).max(2000),
  servings: z.number().int().min(1).max(12),
});
const point = z.tuple([z.number().int().min(4).max(96), z.number().int().min(4).max(96)]);
const pose = z.object({
  head: point,
  neck: point,
  hip: point,
  elbow: point,
  hand: point,
  knee: point,
  foot: point,
});
export const CoachDiagram = z.object({ start: pose, end: pose });
export type CoachDiagram = z.infer<typeof CoachDiagram>;
export const CoachVideo = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  });
export const CoachGuide = z.object({
  video: CoachVideo.optional(),
  picture: z
    .discriminatedUnion("kind", [
      z.object({
        kind: z.literal("photo"),
        jpeg: z.string().max(COACH_PHOTO_MAX_BASE64).startsWith("/9j/").base64(),
      }),
      z.object({ kind: z.literal("diagram"), drawing: CoachDiagram }),
    ])
    .optional(),
});
export type CoachGuide = z.infer<typeof CoachGuide>;
export const COACH_ACTIVE_PLAN_ID = "86a18bad-5437-431c-91d7-acc94200af23";
export const COACH_PREFERENCES_RECORD_ID = "preferences";

const groceryItem = z.object({
  name: title,
  quantity,
  unit: z.string().trim().max(48),
});

export const CoachPayload = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("exercise"),
    name: title,
    category: z.enum(["strength", "cardio"]),
    equipment: z.string().trim().max(120),
    primaryMuscle: z.string().trim().max(120).optional(),
    instructions: note,
    cardioTarget: CoachActivityTarget.optional(),
  }),
  CoachTrainingPlan,
  CoachWorkoutEntry,
  CoachMealEntry,
  CoachRecipeEntry,
  CoachPlannedMealEntry,
  z.object({
    kind: z.literal("food"),
    name: title,
    portion: z.string().trim().max(120),
    barcode: CoachBarcode.optional(),
    kcal: quantity.nullable(),
    protein: quantity.nullable(),
    carbs: quantity.nullable(),
    fat: quantity.nullable(),
  }),
  z
    .object({
      kind: z.literal("nutrition_target"),
      kcal: z.number().int().min(0).max(20_000).nullable(),
      protein: quantity.nullable(),
      carbs: quantity.nullable(),
      fat: quantity.nullable(),
      waterMl: z.number().int().min(0).max(10_000).nullable().optional(),
    })
    .refine(
      (target) =>
        [target.kcal, target.protein, target.carbs, target.fat, target.waterMl ?? null].some(
          (v) => v !== null,
        ),
      "Enter at least one target.",
    ),
  groceryItem.extend({
    kind: z.literal("shopping_item"),
    quantity: quantity.positive(),
    purchased: z.boolean(),
  }),
  groceryItem.extend({
    kind: z.literal("pantry_item"),
    expiresOn: date.nullable(),
  }),
  z
    .object({
      kind: z.literal("cardio"),
      name: title,
      exerciseId: identifier.optional(),
      minutes: z.number().nonnegative().max(1440),
      kilometers: quantity.nullable(),
      /** Session energy is separate from meals and daily device totals. */
      energy: z
        .object({
          kcal: z.number().int().min(0).max(100_000),
          source: z.enum(["manual", "walking_estimate"]),
        })
        .optional(),
      route: CoachRoute.optional(),
      reps: z.number().int().min(1).max(500).optional(),
      intervals: z
        .array(
          z.object({
            workSeconds: z.number().int().positive().max(3600),
            restSeconds: z.number().int().min(0).max(3600),
          }),
        )
        .max(60),
      /** How hard it felt, from 1 (easy) to 10 (all out). */
      effort: z.number().int().min(1).max(10).nullable().optional(),
      /** The phone health store it was imported from; manual entries have none. */
      source: CoachDeviceSource.optional(),
      notes: note,
    })
    .refine(
      (entry) =>
        entry.minutes > 0 ||
        (entry.reps !== undefined &&
          entry.kilometers === null &&
          !entry.route &&
          !entry.intervals.length),
      { message: "Enter a duration or completed repetitions.", path: ["minutes"] },
    )
    .refine(
      (entry) =>
        entry.energy?.source !== "walking_estimate" ||
        (entry.exerciseId === "walk" && entry.minutes > 0 && (entry.kilometers ?? 0) > 0),
      {
        message: "A walking estimate requires a walk with distance and duration.",
        path: ["energy"],
      },
    ),
  ...COACH_TRAINING_PAYLOADS,
  ...COACH_NUTRITION_PAYLOADS,
  ...COACH_WELLNESS_PAYLOADS,
]);
export type CoachPayload = z.infer<typeof CoachPayload>;
export type CoachKind = CoachPayload["kind"];
export const COACH_TEMPLATE_ID = "coach";

export const CoachEntry = z.object({
  id: identifier,
  date,
  revision: z.number().int().positive(),
  entry: CoachPayload,
});
export type CoachEntry = z.infer<typeof CoachEntry>;

const context = z.object({ botId: identifier });
/**
 * One card in a Coach message. A message can hold a plan and a log card, so a client names the
 * card; without `draftId` the server acts only when the message holds a single draft.
 */
const draftRef = z.object({ messageId: identifier, draftId: z.uuid().optional() });
const draftCard = context.extend(draftRef.shape);
const entryId = z.string().uuid();
const kind = z.enum(
  CoachPayload.options.map((option) => option.shape.kind.value) as [CoachKind, ...CoachKind[]],
);
const catalogExercise = z.object({
  id: identifier,
  name: title,
  equipment: z.string(),
  target: z.string(),
  bodyPart: z.string(),
  instructions: z.array(z.string()),
});
export type CoachCatalogExercise = z.infer<typeof catalogExercise>;

const coachSummary = z.object({
  kcal: z.number().nonnegative(),
  knownItems: z.number().int().nonnegative(),
  unknownItems: z.number().int().nonnegative(),
  includesEstimates: z.boolean().optional(),
  /** The part of kcal that comes from text or photo estimates. */
  estimatedKcal: z.number().nonnegative().optional(),
  /** Meals stored in a shape this release cannot read; they are left out of every total. */
  unreadableMeals: z.number().int().nonnegative().optional(),
  macros: z
    .object({
      protein: z.number().nonnegative().nullable(),
      carbs: z.number().nonnegative().nullable(),
      fat: z.number().nonnegative().nullable(),
      partial: z.boolean(),
      includesEstimates: z.boolean(),
    })
    .optional(),
  meals: z.number().int().nonnegative(),
  completedWorkouts: z.number().int().nonnegative(),
  cardioMinutes: z.number().nonnegative(),
  /** Session totals only. Device-wide distance and energy are separate readings. */
  cardio: z
    .object({
      sessions: z.number().int().nonnegative(),
      kilometers: z.number().nonnegative().nullable(),
      longestKm: z.number().nonnegative().nullable(),
      incomplete: z.boolean(),
    })
    .optional(),
  steps: z.number().int().nonnegative().nullable(),
  stepSource: CoachDeviceSource.nullable(),
  weightKg: z.number().positive().nullable(),
  waistCm: z.number().positive().nullable().optional(),
  bodyFatPercent: z.number().positive().nullable().optional(),
  waterMl: z.number().int().nonnegative().optional(),
  sleepMinutes: z.number().int().nonnegative().nullable().optional(),
  distanceMeters: z.number().int().nonnegative().nullable().optional(),
  activeKcal: z.number().int().nonnegative().nullable().optional(),
  restingHeartRate: z.number().int().min(25).max(220).nullable().optional(),
  /** The phone each shown health value came from; a manual value has none. */
  healthSources: z.partialRecord(CoachHealthMetric, CoachDeviceSource).optional(),
  /** The daily target in effect on the date: the latest one set on or before it. */
  target: z
    .object({
      kcal: z.number().nullable(),
      protein: z.number().nullable(),
      carbs: z.number().nullable(),
      fat: z.number().nullable(),
      waterMl: z.number().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export const coachRpc = {
  coach: {
    reminders: oc.input(context).output(CoachReminderSettings),
    saveReminders: oc
      .input(context.extend({ settings: CoachReminderChoices }))
      .output(CoachReminderSettings),
    /** Skips the food check-in in this message for its day. */
    skipCheckIn: oc
      .input(context.extend({ messageId: identifier }))
      .output(z.object({ skipped: z.literal(true) })),
    status: oc.input(context).output(z.object({ available: z.boolean() })),
    entries: oc
      .input(
        context.extend({
          kind,
          from: date.optional(),
          through: date.optional(),
          cursor: identifier.optional(),
        }),
      )
      .output(z.object({ entries: z.array(CoachEntry), cursor: identifier.nullable() })),
    entry: oc.input(context.extend({ id: identifier })).output(CoachEntry.nullable()),
    /** Recipes that use what the pantry holds on the date, soonest-expiring stock first. */
    pantryRecipes: oc.input(context.extend({ date })).output(
      z.object({
        recipes: z.array(
          z.object({
            recipe: CoachEntry,
            inPantry: z.number().int().positive(),
            ingredients: z.number().int().positive(),
            expiringSoon: z.boolean(),
          }),
        ),
      }),
    ),
    /** Each exercise's heaviest completed set, latest session and suggested next load. */
    exerciseRecords: oc.input(context).output(
      z.object({
        exercises: z.array(
          z.object({
            exerciseId: identifier,
            exerciseName: title,
            best: z
              .object({
                kg: z.number().positive(),
                reps: z.number().int().positive(),
                date,
                workoutId: identifier,
              })
              .nullable(),
            last: z.object({ date, workoutId: identifier }),
            nextKg: z.number().positive().nullable(),
          }),
        ),
      }),
    ),
    /** A recipe's ingredients as shopping items, marked when the pantry or open list has them. */
    recipeShopping: oc.input(context.extend({ recipeId: identifier })).output(
      z.object({
        items: z.array(
          groceryItem.extend({
            quantity: quantity.positive(),
            have: z.enum(["pantry", "list"]).nullable(),
          }),
        ),
      }),
    ),
    /** Adds the named ingredients of a recipe to the open shopping list, skipping any already on it. */
    addRecipeShopping: oc
      .input(context.extend({ recipeId: identifier, names: z.array(title).min(1).max(30) }))
      .output(z.object({ added: z.number().int().nonnegative() })),
    /** The owner's saved foods whose name contains the query, or whose barcode is the query. */
    foods: oc
      .input(context.extend({ query: z.string().trim().min(1).max(120) }))
      .output(z.object({ foods: z.array(CoachEntry) })),
    activePlan: oc.input(context).output(CoachEntry.nullable()),
    guide: oc
      .input(context.extend({ exerciseId: identifier }))
      .output(z.object({ revision: z.number().int().nonnegative(), guide: CoachGuide })),
    saveGuide: oc
      .input(
        context.extend({
          exerciseId: identifier,
          expectedRevision: z.number().int().nonnegative(),
          guide: CoachGuide,
        }),
      )
      .output(z.object({ revision: z.number().int().positive(), guide: CoachGuide })),
    drawExercise: oc.input(context.extend({ name: title })).output(CoachDiagram),
    preferences: oc.input(context).output(CoachPreferenceRecord.nullable()),
    savePreferences: oc
      .input(
        context.extend({
          preferences: CoachPreferences,
          expectedRevision: z.number().int().nonnegative(),
        }),
      )
      .output(CoachPreferenceRecord),
    generatePlan: oc
      .input(context.extend({ preferences: CoachPlanPreferences }))
      .output(CoachPlanReview),
    starterPlan: oc.input(context).output(CoachPlanReview),
    reviewLog: oc.input(draftCard).output(CoachLogReview),
    reviewPlan: oc.input(draftCard).output(CoachPlanReview),
    cancelDraft: oc.input(draftCard).output(z.object({ status: CoachDraftStatus })),
    previewImport: oc
      .input(context.extend({ archive: CoachImportFile }))
      .output(CoachImportPreview),
    importHistory: oc
      .input(
        context.extend({
          archive: CoachImportFile,
          fingerprint: z.string().length(64),
          kinds: z.array(CoachImportKind).min(1).max(2),
        }),
      )
      .output(z.object({ imported: z.number().int().nonnegative() })),
    location: oc.input(context.extend(CoachMapLookup.shape)).output(CoachMapResult),
    today: oc.input(context.extend({ date })).output(coachSummary),
    progress: oc
      .input(context.extend({ through: date, days: z.literal([7, 28]).optional() }))
      .output(z.object({ days: z.array(coachSummary.extend({ date })).max(28) })),
    /** Saves a private page that shows the metric over the range, read fresh each time it opens. */
    saveReport: oc
      .input(
        context.extend({
          title,
          metric: CoachReportMetric,
          from: date,
          through: date,
          labels: CoachReportLabels,
          units: CoachUnits.optional(),
        }),
      )
      .output(z.object({ pageId: identifier })),
    catalog: oc
      .input(
        context.extend({
          query: z.string().trim().max(120),
          equipment: title.optional(),
          offset: z.number().int().min(0).max(10_000).default(0),
        }),
      )
      .output(
        z.object({
          exercises: z.array(catalogExercise),
          nextOffset: z.number().int().nullable(),
          equipmentOptions: z.array(title).optional(),
        }),
      ),
    save: oc
      .input(
        context.extend({
          id: entryId,
          date,
          expectedRevision: z.number().int().min(0),
          entry: CoachPayload,
          fromPlan: z.object({ id: entryId, revision: z.number().int().positive() }).optional(),
          fromTrainingPlan: z
            .object({
              revision: z.number().int().positive(),
              dayIndex: z.number().int().min(0).max(6),
            })
            .optional(),
          replacePlan: z.literal(true).optional(),
          /** The chat draft this save confirms, so its card records the outcome. */
          draft: draftRef.optional(),
        }),
      )
      .output(CoachEntry),
    remove: oc
      .input(
        context.extend({
          id: z.union([entryId, CoachHealthRecordId]),
          expectedRevision: z.number().int().positive(),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    scanIngredients: oc
      .input(
        context.extend({
          photo: z.string().min(1).max(COACH_PHOTO_MAX_BASE64),
        }),
      )
      .output(CoachIngredientScan),
    generateRecipe: oc
      .input(
        context.extend({
          ingredients: z.string().trim().min(1).max(2400),
          cuisine: z.string().trim().max(80),
          meal: z.enum(["any", "breakfast", "lunch", "dinner", "snack"]),
          diet: z.enum(["any", "vegetarian", "vegan"]),
          highProtein: z.boolean(),
          servings: z.number().int().min(1).max(12),
          notes: z.string().trim().max(600),
        }),
      )
      .output(CoachGeneratedRecipe),
    mealEstimate: oc
      .input(
        context
          .extend({
            description: z.string().trim().max(2400),
            photo: z.string().max(COACH_PHOTO_MAX_BASE64).optional(),
          })
          .refine(
            (input) => input.description || input.photo,
            "Describe a meal or choose a photo.",
          ),
      )
      .output(CoachMealEstimate),
    training: coachTrainingRpc,
    nutrition: coachNutritionRpc,
    health: coachHealthRpc,
  },
};
