import type { CoachWorkout } from "@rakazo/core";
import * as z from "zod";

/**
 * An unfinished workout as the phone keeps it. Its entry is held as the editor last showed it,
 * which may have no name or sets yet: the editor checks it against the full schema before any save.
 */
const unfinishedWorkout = z.custom<CoachWorkout>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    value.kind === "workout" &&
    "status" in value &&
    value.status === "in_progress" &&
    "sets" in value &&
    Array.isArray(value.sets),
);

export const CoachWorkoutDraftRecord = z.object({
  owner: z.string(),
  botId: z.string().min(1),
  id: z.string().min(1).max(120),
  date: z.iso.date(),
  /** The revision the server last confirmed; a replay is sent against it. */
  revision: z.number().int().min(0),
  entry: unfinishedWorkout,
  /** The last save sent for this copy and the revision it was sent against, until its answer. */
  sent: z.object({ revision: z.number().int().min(0), entry: unfinishedWorkout }).optional(),
});
