import * as z from "zod";
import { CoachClockTime } from "./coach-log.js";

const time = CoachClockTime;

/**
 * How Coach's check-ins behave. Their schedules and pause live on their routines; these settings
 * hold what only Coach decides. Older rows also hold fields that moved to the routines.
 */
export const CoachReminderSettings = z.object({
  /** Opens the meal window a food check-in looks at; the window closes when the check-in is due. */
  foodWindowStart: time.default("11:00"),
  /** A next step after a confirmed log. */
  followUp: z.boolean().default(false),
  quietHours: z.object({ start: time, end: time }).nullable().default(null),
  /** The local date the owner skipped the food check-in; any other date checks in again. */
  skipFoodOn: z.iso.date().nullable().default(null),
});
export type CoachReminderSettings = z.infer<typeof CoachReminderSettings>;

/** What the owner edits; a skip comes only from the check-in itself. */
export const CoachReminderChoices = CoachReminderSettings.omit({ skipFoodOn: true });
export type CoachReminderChoices = z.infer<typeof CoachReminderChoices>;
