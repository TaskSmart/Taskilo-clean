import * as z from "zod";
import { CoachMapRequest } from "./coach-location.js";
import { CoachHealthMetric } from "./coach-wellness.js";

export const CoachSummaryView = z.enum([
  "map",
  "nutrition",
  "training",
  "health",
  ...CoachHealthMetric.options,
]);
export type CoachSummaryView = z.infer<typeof CoachSummaryView>;

export const CoachSummaryBlock = z.object({
  map: CoachMapRequest.optional(),
  kind: z.literal("coach_summary"),
  view: CoachSummaryView,
  date: z.iso.date(),
});
export type CoachSummaryBlock = z.infer<typeof CoachSummaryBlock>;

/** A scheduled check-in in the owner's Coach chat; each client shows the figures it reads. */
export const CoachCheckInBlock = z.object({
  kind: z.literal("coach_check_in"),
  check: z.enum(["weekly", "food", "shopping"]),
  date: z.iso.date(),
  /** Set once the owner skips this food check-in. */
  skipped: z.boolean().optional(),
});
export type CoachCheckInBlock = z.infer<typeof CoachCheckInBlock>;
