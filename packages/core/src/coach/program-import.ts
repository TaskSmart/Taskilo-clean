import type { CoachPlanProposal } from "@rakazo/contracts";
import { trimEndChars } from "@rakazo/contracts";
import { coachWeekdaysIn } from "./plan-schedule.js";

type Day = CoachPlanProposal["days"][number];
type Exercise = Day["exercises"][number];

/** What a pasted program reads as, with every line it could not place so the owner can see it. */
export type CoachProgramImport = { proposal: CoachPlanProposal | null; skipped: string[] };

const MAX_DAYS = 7;
const MAX_EXERCISES = 30;
const DEFAULT_MINUTES = 45;
const DEFAULT_REST = 60;
const MAX_SKIPPED = 50;

const WEEKDAY =
  /^(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i;
const DAY_HEADER =
  /^(?:#+\s*)?(?:(?:day|session|workout|week\s*\d+\s*day)\s*\d+\b|[A-Z]\s*[:.)-])/i;
const SETS_REPS = /(\d{1,2})\s*[x×*]\s*(\d{1,3})(?:\s*(?:-|–|to)\s*\d{1,3})?\s*(?:reps?)?/i;
const SETS_OF_REPS =
  /(\d{1,2})\s*sets?\s*(?:of|x|×)\s*(\d{1,3})(?:\s*(?:-|–|to)\s*\d{1,3})?\s*(?:reps?)?/i;
const REST = /rest\s*(?::\s*)?(\d{1,3})\s*(s|sec|secs|seconds|m|min|mins|minutes)?\b/i;
const MINUTES = /(?:\(\s*)?(\d{1,3})\s*(?:minutes|mins?)\s*\)?/i;
const BULLET = /^\s*(?:[-*•·]|\d{1,2}[.)]|[a-z][.)])\s+/i;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function title(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, 120);
}

function exercise(line: string): Exercise | null {
  const text = line.replace(BULLET, "");
  const match = SETS_OF_REPS.exec(text) ?? SETS_REPS.exec(text);
  if (!match) return null;
  const name = title(trimEndChars(text.slice(0, match.index).trimEnd(), ":-–@,"));
  if (!name) return null;
  const rest = REST.exec(text.slice(match.index));
  const restSeconds = rest
    ? Number(rest[1]) * (rest[2] && /^m/i.test(rest[2]) ? 60 : 1)
    : DEFAULT_REST;
  return {
    exerciseName: name,
    sets: clamp(Number(match[1]), 1, 20),
    reps: clamp(Number(match[2]), 1, 500),
    restSeconds: clamp(restSeconds, 0, 900),
  };
}

function header(line: string): Omit<Day, "exercises"> | null {
  const text = line.replace(/^#+\s*/, "").trim();
  const endsWithColon = /:\s*$/.test(text);
  if (!DAY_HEADER.test(text) && !WEEKDAY.test(text) && !endsWithColon) return null;
  if (exercise(text)) return null;
  const minutes = MINUTES.exec(text);
  const name = title(trimEndChars(text.replace(MINUTES, "").trimEnd(), ":-–"));
  const weekdays = coachWeekdaysIn(text);
  return {
    name: name || "Workout",
    minutes: minutes ? clamp(Number(minutes[1]), 1, 240) : DEFAULT_MINUTES,
    ...(weekdays.length ? { weekdays } : {}),
  };
}

/**
 * Reads a program pasted as text: a title line, day headings such as "Day 1: Upper (45 min)",
 * "Monday" or "A:", and exercises such as "Bench press 3x8 rest 90s" or "Squat 4 sets of 5".
 * Nothing here is saved; the owner reviews the plan it proposes. Lines it cannot read are listed.
 */
export function parseCoachProgram(text: string): CoachProgramImport {
  const days: Day[] = [];
  const skipped: string[] = [];
  let name = "";
  let current: Day | null = null;
  const skip = (line: string) => {
    if (skipped.length < MAX_SKIPPED) skipped.push(line.slice(0, 200));
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const move = exercise(line);
    if (move) {
      if (!current) {
        current = { name: "Workout", minutes: DEFAULT_MINUTES, exercises: [] };
        days.push(current);
      }
      if (current.exercises.length < MAX_EXERCISES) current.exercises.push(move);
      else skip(line);
      continue;
    }
    const day = header(line);
    if (day && days.length < MAX_DAYS) {
      current = { ...day, exercises: [] };
      days.push(current);
      continue;
    }
    if (!name && days.length === 0 && !day) {
      name = title(line.replace(/^#+\s*/, "").replace(/^(?:program|plan|name)\s*:\s*/i, ""));
      continue;
    }
    skip(line);
  }
  const filled = days.filter((day) => day.exercises.length > 0);
  for (const day of days) if (!day.exercises.length) skip(day.name);
  if (!filled.length) return { proposal: null, skipped };
  return {
    proposal: { name: name || "Imported program", goal: "", equipment: "", days: filled },
    skipped,
  };
}
