import * as z from "zod";

export const CoachSummaryView = z.enum(["nutrition", "training"]);
export type CoachSummaryView = z.infer<typeof CoachSummaryView>;

export const CoachSummaryBlock = z.object({
  kind: z.literal("coach_summary"),
  view: CoachSummaryView,
  date: z.iso.date(),
});
export type CoachSummaryBlock = z.infer<typeof CoachSummaryBlock>;

/** A scheduled check-in in the owner's Coach chat; each client shows the figures it reads. */
export const CoachCheckInBlock = z.object({
  kind: z.literal("coach_check_in"),
  check: z.enum(["weekly", "food"]),
  date: z.iso.date(),
  /** Set once the owner skips this food check-in. */
  skipped: z.boolean().optional(),
});
export type CoachCheckInBlock = z.infer<typeof CoachCheckInBlock>;
