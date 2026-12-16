import { CoachReminderSettings } from "@rakazo/contracts";
import { wallClock, zonedDateTime } from "../primitives/time.js";

const FALLBACK_WINDOW_MS = 3 * 60 * 60_000;

export function defaultCoachReminders(): CoachReminderSettings {
  return CoachReminderSettings.parse({});
}

/** Whether `now` is in quiet hours on the owner's clock; the hours may cross midnight. */
export function coachQuietAt(
  quiet: CoachReminderSettings["quietHours"],
  timezone: string,
  now: Date,
) {
  if (!quiet) return false;
  const time = wallClock(now, timezone).slice(11, 16);
  return quiet.start < quiet.end
    ? quiet.start <= time && time < quiet.end
    : quiet.start <= time || time < quiet.end;
}

/**
 * The meal window a food check-in due at `due` looks at: from the window's start that local day
 * until the check-in is due, or the three hours before it when the start is not earlier.
 */
export function coachMealWindow(start: string, due: Date, timezone: string) {
  const date = wallClock(due, timezone).slice(0, 10);
  const opens = zonedDateTime(`${date}T${start}`, timezone);
  const from = opens && opens < due ? opens : new Date(due.getTime() - FALLBACK_WINDOW_MS);
  return { date, from, to: due };
}
