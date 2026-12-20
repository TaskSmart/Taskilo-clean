/** The indices of a plan's days scheduled on a date (YYYY-MM-DD), in plan order. */
export function coachPlanDaysOn(
  plan: { days: readonly { weekdays?: readonly number[] }[] },
  date: string,
): number[] {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return plan.days.flatMap((day, index) => (day.weekdays?.includes(weekday) ? [index] : []));
}

const WEEKDAY_NAMES = [
  ["sun", "sunday"],
  ["mon", "monday"],
  ["tue", "tues", "tuesday"],
  ["wed", "wednesday"],
  ["thu", "thur", "thurs", "thursday"],
  ["fri", "friday"],
  ["sat", "saturday"],
] as const;

/** The weekdays an English day heading names, such as "Monday" or "Mon & Thu: Upper". */
export function coachWeekdaysIn(heading: string): number[] {
  const words = heading.toLowerCase().split(/[^a-z]+/);
  return WEEKDAY_NAMES.flatMap((names, weekday) =>
    words.some((word) => (names as readonly string[]).includes(word)) ? [weekday] : [],
  );
}

/** Monday first; weekday values count from Sunday (0), as `Date.getUTCDay` does. */
export const COACH_WEEK = [1, 2, 3, 4, 5, 6, 0] as const;

/** Spread selected weekdays over the ordered sessions of a repeating week. */
export function coachWeeklySchedule(count: number, weekdays: readonly number[] = []) {
  const days = COACH_WEEK.filter((day) => weekdays.includes(day));
  return Array.from({ length: count }, (_, i) => days.filter((_, j) => j % count === i));
}

/** A weekday's name in the reader's language. */
export function coachWeekdayName(weekday: number, locale: string, style: "short" | "long") {
  // 4 January 2026 is a Sunday, so day `d` of that week is weekday `d`.
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" }).format(
    new Date(Date.UTC(2026, 0, 4 + weekday)),
  );
}
