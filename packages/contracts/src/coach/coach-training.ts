import { oc } from "@orpc/contract";
import * as z from "zod";
import { CoachIntervalTarget } from "./coach-activity.js";
import { CoachPlanReview } from "./coach-plan.js";
import { CoachRoute } from "./coach-route.js";

const title = z.string().trim().min(1).max(120);
const note = z.string().trim().max(2000);
const identifier = z.string().min(1).max(120);
const date = z.iso.date();
const revision = z.number().int().positive();
const expectedRevision = z.number().int().min(0);

/** What a planned run aims for. Every target is optional: a run can be planned by name alone. */
export const CoachRunPlan = z.object({
  name: title,
  minutes: z.number().int().min(1).max(600).nullable(),
  kilometers: z.number().positive().max(1000).nullable(),
  intervals: CoachIntervalTarget.nullable(),
  /** The saved route to run it on. */
  routeId: z.uuid().optional(),
  notes: note,
});
export type CoachRunPlan = z.infer<typeof CoachRunPlan>;

/** A run planned for a date, and what became of it. */
export const CoachRunSessionEntry = CoachRunPlan.extend({
  kind: z.literal("run_session"),
  status: z.enum(["planned", "completed", "skipped"]),
  /** The cardio record that completed it. */
  cardioId: z.uuid().optional(),
}).refine(
  (run) => (run.status === "completed") === (run.cardioId !== undefined),
  "A completed run links the cardio it was done in, and only then.",
);
export type CoachRunSessionEntry = z.infer<typeof CoachRunSessionEntry>;
export type CoachRunStatus = CoachRunSessionEntry["status"];

/** A route kept to run again. */
export const CoachSavedRouteEntry = z.object({
  kind: z.literal("route"),
  name: title,
  route: CoachRoute,
  notes: note,
});
export type CoachSavedRouteEntry = z.infer<typeof CoachSavedRouteEntry>;

/** Training and running record kinds; each joins the shared Coach record union. */
export const COACH_TRAINING_PAYLOADS = [CoachRunSessionEntry, CoachSavedRouteEntry] as const;

export const CoachRunRecord = z.object({
  id: identifier,
  date,
  revision,
  entry: CoachRunSessionEntry,
});
export type CoachRunRecord = z.infer<typeof CoachRunRecord>;

export const CoachRouteRecord = z.object({
  id: identifier,
  date,
  revision,
  entry: CoachSavedRouteEntry,
});
export type CoachRouteRecord = z.infer<typeof CoachRouteRecord>;

/** A saved route without its points, for lists. */
export const CoachRouteSummary = z.object({
  id: identifier,
  date,
  revision,
  name: title,
  kilometers: z.number().nonnegative(),
});
export type CoachRouteSummary = z.infer<typeof CoachRouteSummary>;

/** A cardio record entered by hand to complete a planned run. */
export const CoachRunManualCardio = z.object({
  id: z.uuid(),
  date,
  minutes: z.number().positive().max(1440),
  kilometers: z.number().positive().max(1000).nullable(),
  effort: z.number().int().min(1).max(10).nullable(),
  notes: note,
});
export type CoachRunManualCardio = z.infer<typeof CoachRunManualCardio>;

/** Completed workouts over time, oldest first. */
export const CoachWorkoutTrends = z.object({
  sessions: z.array(
    z.object({ workoutId: identifier, date, volume: z.number().nonnegative().nullable() }),
  ),
  exercises: z.array(
    z.object({
      exerciseId: identifier,
      exerciseName: title,
      /** The heaviest completed working load in each workout that had one. */
      points: z.array(z.object({ workoutId: identifier, date, kg: z.number().positive() })),
    }),
  ),
});
export type CoachWorkoutTrends = z.infer<typeof CoachWorkoutTrends>;

const context = z.object({ botId: identifier });
const runChange = context.extend({ id: z.uuid(), expectedRevision: revision });

/** Training and running procedures, served under `coach.training`. */
export const coachTrainingRpc = {
  /** The owner's planned, completed and skipped runs, latest date first. */
  runs: oc.input(context).output(z.object({ runs: z.array(CoachRunRecord) })),
  /**
   * Reads a program pasted as text into an unsaved plan for the owner to review, with the lines it
   * could not read. Saves nothing and calls no model.
   */
  importProgram: oc
    .input(context.extend({ text: z.string().trim().min(1).max(20_000) }))
    .output(z.object({ plan: CoachPlanReview, skipped: z.array(z.string().max(200)).max(50) })),
  /** Volume and heaviest loads across the owner's latest completed workouts, oldest first. */
  workoutTrends: oc.input(context).output(CoachWorkoutTrends),
  /** Plans a new run, or changes a planned one. */
  planRun: oc
    .input(context.extend({ id: z.uuid(), date, expectedRevision, run: CoachRunPlan }))
    .output(CoachRunRecord),
  /** Moves a planned run to another date. */
  moveRun: oc.input(runChange.extend({ date })).output(CoachRunRecord),
  skipRun: oc.input(runChange).output(CoachRunRecord),
  /** Completes a planned run with a saved cardio record, or with one entered by hand. */
  completeRun: oc
    .input(
      runChange.extend({
        done: z.union([
          z.object({ cardioId: z.uuid() }),
          z.object({ cardio: CoachRunManualCardio }),
        ]),
      }),
    )
    .output(CoachRunRecord),
  routes: oc.input(context).output(z.object({ routes: z.array(CoachRouteSummary) })),
  route: oc.input(context.extend({ id: z.uuid() })).output(CoachRouteRecord.nullable()),
  /** Keeps the route of a recorded cardio record to run again. */
  saveRoute: oc
    .input(context.extend({ id: z.uuid(), cardioId: z.uuid(), name: title }))
    .output(CoachRouteRecord),
  renameRoute: oc.input(runChange.extend({ name: title })).output(CoachRouteRecord),
};
