import type { CoachActivityTarget, CoachPayload, RpcOutput } from "@rakazo/contracts";

export type CoachCustomExercise = Extract<CoachPayload, { kind: "exercise" }>;

export function newCoachActivityTarget(mode: CoachActivityTarget["mode"]): CoachActivityTarget {
  switch (mode) {
    case "countdown":
      return { mode, minutes: 15 };
    case "intervals":
      return { mode, workSeconds: 60, restSeconds: 60, rounds: 6 };
    case "reps":
      return { mode, reps: 20 };
    case "stopwatch":
      return { mode };
  }
}

export function coachActivityProgress(target: CoachActivityTarget, elapsedSeconds: number) {
  if (target.mode === "countdown") {
    const remaining = Math.max(0, target.minutes * 60 - elapsedSeconds);
    return { remaining, finished: remaining === 0 };
  }
  if (target.mode !== "intervals") return { remaining: elapsedSeconds, finished: false };

  const period = target.workSeconds + target.restSeconds;
  const seconds = Math.max(0, elapsedSeconds);
  const round = Math.min(target.rounds, Math.floor(seconds / period) + 1);
  const lastWork = period * (target.rounds - 1) + target.workSeconds;
  if (seconds >= lastWork) return { remaining: 0, finished: true, round };
  const inRound = seconds % period;
  const recovering = inRound >= target.workSeconds;
  return {
    remaining: (recovering ? period : target.workSeconds) - inRound,
    finished: false,
    round,
    recovering,
  };
}

export function coachCompletedIntervals(
  target: CoachActivityTarget | undefined,
  elapsedSeconds: number,
) {
  const intervals = [];
  if (target?.mode === "intervals") {
    const period = target.workSeconds + target.restSeconds;
    for (let round = 0; round < target.rounds; round++) {
      const available = Math.floor(elapsedSeconds - round * period);
      if (available <= 0) break;
      intervals.push({
        workSeconds: Math.min(available, target.workSeconds),
        restSeconds:
          round < target.rounds - 1
            ? Math.max(0, Math.min(available - target.workSeconds, target.restSeconds))
            : 0,
      });
    }
  }
  return intervals;
}

export function coachActivityEntry(
  id: string,
  setup: CoachCustomExercise,
  elapsedSeconds: number,
  completedReps: number,
): Extract<CoachPayload, { kind: "cardio" }> {
  const target = setup.cardioTarget;
  return {
    kind: "cardio",
    name: setup.name,
    exerciseId: id,
    minutes: target?.mode === "reps" ? 0 : Math.min(1440, Math.max(1, elapsedSeconds) / 60),
    kilometers: null,
    intervals: coachCompletedIntervals(target, elapsedSeconds),
    ...(target?.mode === "reps" ? { reps: completedReps } : {}),
    notes: "",
  };
}

type Cardio = Extract<CoachPayload, { kind: "cardio" }>;

/** Level walking on firm ground, 2024 Adult Compendium 17151–17231.
 * Subtract one resting MET so the result estimates active energy only.
 * https://pacompendium.com/walking/ */
export function coachWalkKcal(minutes: number, kilometers: number | null, weightKg: number | null) {
  if (
    !kilometers ||
    !weightKg ||
    !(weightKg > 0 && weightKg <= 1000) ||
    !(minutes > 0 && minutes <= 1440)
  )
    return null;
  const mph = ((kilometers / 1.609344) * 60) / minutes;
  if (!(mph > 0 && mph <= 5.5)) return null;
  const met =
    mph < 2
      ? 2.3
      : mph < 2.5
        ? 2.8
        : mph < 2.8
          ? 3
          : mph < 3.5
            ? 3.8
            : mph < 4
              ? 4.8
              : mph < 4.5
                ? 5.5
                : mph < 5
                  ? 7
                  : 8.5;
  const kcal = Math.round(((met - 1) * weightKg * minutes) / 60);
  return kcal <= 100_000 ? kcal : null;
}

/** A correction to the walk invalidates an earlier calculation, but not a reading typed by the owner. */
export function changeCoachCardio(
  entry: Cardio,
  update: Partial<Pick<Cardio, "exerciseId" | "name" | "minutes" | "kilometers">>,
): Cardio {
  const next = { ...entry, ...update };
  if (
    entry.energy?.source === "walking_estimate" &&
    (entry.minutes !== next.minutes ||
      entry.kilometers !== next.kilometers ||
      entry.exerciseId !== next.exerciseId)
  ) {
    delete next.energy;
  }
  return next;
}

type CardioDay = Pick<RpcOutput<"coach/today">, "cardioMinutes" | "cardio"> & { date: string };

/** Progress reads newest first. Never infer a period total from a page of GPS records. */
export function coachCardioPeriod(days: readonly CardioDay[]) {
  const ordered = [...days].reverse();
  const width = days.length > 7 ? 7 : 1;
  const points: { date: string; value: number }[] = [];
  let minutes = 0;
  let sessions = 0;
  let kilometers: number | null = null;
  let longestKm: number | null = null;
  let incomplete = false;
  const detailed = days.every((day) => day.cardio !== undefined);
  for (const [i, day] of ordered.entries()) {
    const value = day.cardioMinutes;
    minutes += value;
    if (i % width === 0) points.push({ date: day.date, value });
    else points[points.length - 1]!.value += value;
    const detail = day.cardio;
    if (!detail) continue;
    sessions += detail.sessions;
    incomplete ||= detail.incomplete;
    if (detail.kilometers !== null) kilometers = (kilometers ?? 0) + detail.kilometers;
    if (detail.longestKm !== null) longestKm = Math.max(longestKm ?? 0, detail.longestKm);
  }
  return {
    minutes,
    points,
    incomplete,
    sessions: detailed ? sessions : null,
    kilometers: detailed ? kilometers : null,
    longestKm: detailed ? longestKm : null,
  };
}

/** Keep a stale result visible on refresh failure, but never claim a failed read is empty. */
export function coachCardioReads(
  reads: readonly {
    error: unknown;
    isPaused: boolean;
    isFetching: boolean;
    refetch: () => Promise<unknown>;
  }[],
) {
  const failed = reads.filter((read) => read.error || read.isPaused);
  return {
    failed: failed.length > 0,
    retrying: failed.some((read) => read.isFetching),
    retry: () => {
      for (const read of failed) void read.refetch();
    },
  };
}
