import type {
  CoachEntry,
  CoachPayload,
  CoachRouteRecord,
  CoachRouteSummary,
  CoachRunManualCardio,
  CoachRunPlan,
  CoachRunRecord,
  CoachRunSessionEntry,
} from "@rakazo/contracts";
import { ClientError } from "../primitives/client-error.js";
import { coachRouteKilometers } from "./run-route.js";

/** The exercise a run is recorded under when nothing more specific was chosen. */
export const COACH_RUN_EXERCISE_ID = "run";

function requirePlanned(run: CoachRunSessionEntry) {
  if (run.status !== "planned")
    throw new ClientError(
      "CONFLICT",
      run.status === "completed" ? "This run is already completed." : "This run was skipped.",
    );
}

/** A new planned run, or the planned run changed to the plan. Done runs keep what they record. */
export function planCoachRun(
  previous: CoachRunSessionEntry | undefined,
  plan: CoachRunPlan,
): CoachRunSessionEntry {
  if (previous) requirePlanned(previous);
  const { routeId, ...rest } = plan;
  return { kind: "run_session", ...rest, ...(routeId ? { routeId } : {}), status: "planned" };
}

/** Refuses a run that is already done: only a planned run moves to another date. */
export function requirePlannedCoachRun(run: CoachRunSessionEntry) {
  requirePlanned(run);
  return run;
}

export function skipCoachRun(run: CoachRunSessionEntry): CoachRunSessionEntry {
  if (run.status === "skipped") return run;
  requirePlanned(run);
  return { ...run, status: "skipped" };
}

export function completeCoachRun(
  run: CoachRunSessionEntry,
  cardioId: string,
): CoachRunSessionEntry {
  if (run.status === "completed" && run.cardioId === cardioId) return run;
  requirePlanned(run);
  return { ...run, status: "completed", cardioId };
}

/** The cardio record a run entered by hand saves, named after the run. */
export function coachRunCardio(
  run: CoachRunSessionEntry,
  cardio: CoachRunManualCardio,
): Extract<CoachPayload, { kind: "cardio" }> {
  return {
    kind: "cardio",
    name: run.name,
    exerciseId: COACH_RUN_EXERCISE_ID,
    minutes: cardio.minutes,
    kilometers: cardio.kilometers,
    intervals: [],
    effort: cardio.effort,
    notes: cardio.notes,
  };
}

/**
 * Runs as a schedule on `today`: planned runs still ahead, planned runs whose date has passed, and
 * the completed and skipped history, latest first.
 */
export function coachRunSchedule(runs: readonly CoachRunRecord[], today: string) {
  const byDate = (a: CoachRunRecord, b: CoachRunRecord) =>
    a.date.localeCompare(b.date) || a.entry.name.localeCompare(b.entry.name);
  const planned = runs.filter(({ entry }) => entry.status === "planned").sort(byDate);
  return {
    upcoming: planned.filter(({ date }) => date >= today),
    missed: planned.filter(({ date }) => date < today),
    history: runs.filter(({ entry }) => entry.status !== "planned").sort((a, b) => byDate(b, a)),
  };
}

/** The completed and skipped runs planned on a saved route, latest first. */
export function coachRouteHistory(runs: readonly CoachRunRecord[], routeId: string) {
  return coachRunSchedule(
    runs.filter(({ entry }) => entry.routeId === routeId),
    "",
  ).history;
}

export function coachRouteSummary({
  id,
  date,
  revision,
  entry,
}: CoachRouteRecord): CoachRouteSummary {
  return {
    id,
    date,
    revision,
    name: entry.name,
    kilometers: coachRouteKilometers(entry.route.points),
  };
}

type CoachRunIntervals = NonNullable<CoachRunPlan["intervals"]>;

/** Custom cardio exercises with an interval target, reusable as a run's intervals. */
export function coachIntervalSets(entries: readonly CoachEntry[]) {
  return entries.flatMap(({ id, entry }) =>
    entry.kind === "exercise" && entry.cardioTarget?.mode === "intervals"
      ? [{ id, name: entry.name, intervals: entry.cardioTarget }]
      : [],
  );
}

/** The saved interval set with exactly these work, recovery and rounds, if any. */
export function coachMatchingIntervalSet(
  sets: ReturnType<typeof coachIntervalSets>,
  intervals: CoachRunIntervals,
) {
  return sets.find(
    (set) =>
      set.intervals.workSeconds === intervals.workSeconds &&
      set.intervals.restSeconds === intervals.restSeconds &&
      set.intervals.rounds === intervals.rounds,
  );
}
