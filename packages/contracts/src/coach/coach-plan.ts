import * as z from "zod";
import { CoachDraftCancelled, CoachDraftSaved, CoachDraftStatus } from "./coach-log.js";

const title = z.string().trim().min(1).max(120);
const exerciseTarget = z.object({
  exerciseName: title,
  sets: z.number().int().min(1).max(20),
  reps: z.number().int().min(1).max(500),
  restSeconds: z.number().int().min(0).max(900),
});
/** A day of the week, 0 for Sunday through 6 for Saturday, as Date.getUTCDay counts them. */
export const CoachWeekday = z.number().int().min(0).max(6);
const trainingDay = z.object({
  name: title,
  minutes: z.number().int().min(1).max(240),
  /** The weekdays this session is planned for; none means it is done whenever the owner chooses. */
  weekdays: z
    .array(CoachWeekday)
    .max(7)
    .refine((days) => new Set(days).size === days.length, "Each weekday appears once.")
    .optional(),
});
const planDetails = z.object({
  name: title,
  goal: z.string().trim().max(2000),
  equipment: z.string().trim().max(120),
});

export const CoachPlanProposal = planDetails.extend({
  days: z
    .array(trainingDay.extend({ exercises: z.array(exerciseTarget).min(1).max(30) }))
    .min(1)
    .max(7),
});
export type CoachPlanProposal = z.infer<typeof CoachPlanProposal>;

export const CoachPlanPreferences = z.object({
  goal: z.string().trim().max(500),
  equipment: z.string().trim().min(1).max(120),
  days: z.number().int().min(1).max(7),
  weekdays: trainingDay.shape.weekdays,
  minutes: z.number().int().min(10).max(120),
});
export type CoachPlanPreferences = z.infer<typeof CoachPlanPreferences>;

/** Weights and distances are stored in kilograms and kilometers and shown in the owner's units. */
export const CoachUnits = z.enum(["metric", "imperial"]);
export type CoachUnits = z.infer<typeof CoachUnits>;

/** Every field is optional, so units can be saved without plan setup. */
export const CoachPreferences = CoachPlanPreferences.partial().extend({
  units: CoachUnits.optional(),
});
export type CoachPreferences = z.infer<typeof CoachPreferences>;

export const CoachPreferenceRecord = z.object({
  preferences: CoachPreferences,
  revision: z.number().int().positive(),
});
export type CoachPreferenceRecord = z.infer<typeof CoachPreferenceRecord>;

export const CoachTrainingPlan = planDetails.extend({
  kind: z.literal("plan"),
  days: CoachPlanProposal.shape.days.element
    .extend({
      exercises: z
        .array(exerciseTarget.extend({ exerciseId: z.string().min(1).max(120) }))
        .min(1)
        .max(30),
    })
    .array()
    .min(1)
    .max(7),
  active: z.boolean(),
});

/**
 * A plan activated from chat keeps the plan as confirmed, so its receipt still shows that plan
 * after the active plan is edited or replaced.
 */
export const CoachPlanOutcome = z.discriminatedUnion("status", [
  CoachDraftSaved.extend({ plan: CoachTrainingPlan.optional() }),
  CoachDraftCancelled,
]);
export type CoachPlanOutcome = z.infer<typeof CoachPlanOutcome>;

export const CoachPlanBlock = z.object({
  kind: z.literal("coach_plan"),
  id: z.uuid(),
  proposal: CoachPlanProposal,
  outcome: CoachPlanOutcome.optional(),
});

export const CoachPlanReview = z.object({
  id: z.string().min(1).max(120),
  date: z.iso.date().optional(),
  revision: z.number().int().min(0),
  entry: CoachTrainingPlan,
  status: CoachDraftStatus.default("open"),
});
export type CoachPlanReview = z.infer<typeof CoachPlanReview>;
