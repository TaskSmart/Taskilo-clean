import type { CoachRunRecord, CoachRunSessionEntry } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { ClientError } from "../primitives/client-error.js";
import {
  coachIntervalSets,
  coachMatchingIntervalSet,
  coachRouteHistory,
  coachRouteSummary,
  coachRunSchedule,
  completeCoachRun,
  planCoachRun,
  skipCoachRun,
} from "./run-schedule.js";

const plan = {
  name: "Easy run",
  minutes: 30,
  kilometers: null,
  intervals: null,
  notes: "",
};
const planned: CoachRunSessionEntry = { kind: "run_session", ...plan, status: "planned" };
const cardioId = "5b3c0a52-0a8f-4f7a-9d0e-8a1f3c2b6d41";
const run = (id: string, date: string, status: CoachRunSessionEntry["status"]): CoachRunRecord => ({
  id,
  date,
  revision: 1,
  entry:
    status === "completed"
      ? { ...planned, name: id, status, cardioId }
      : { ...planned, name: id, status },
});

describe("Coach run schedule", () => {
  it("plans a run and drops an empty route choice", () => {
    expect(planCoachRun(undefined, { ...plan, routeId: undefined })).toEqual(planned);
  });

  it("refuses to change or complete a skipped run, and accepts skipping it again", () => {
    const skipped = skipCoachRun(planned);
    expect(() => planCoachRun(skipped, plan)).toThrow("This run was skipped.");
    expect(() => completeCoachRun(skipped, cardioId)).toThrow(ClientError);
    expect(skipCoachRun(skipped)).toBe(skipped);
    expect(() => skipCoachRun(completeCoachRun(planned, cardioId))).toThrow(
      "This run is already completed.",
    );
  });

  it("completes once and accepts the same completion again", () => {
    const done = completeCoachRun(planned, cardioId);
    expect(done).toMatchObject({ status: "completed", cardioId });
    expect(completeCoachRun(done, cardioId)).toBe(done);
    expect(() => completeCoachRun(done, "0f6f8c8e-6a54-4f5e-9a3c-1c2d3e4f5a6b")).toThrow(
      "This run is already completed.",
    );
  });

  it("offers custom cardio with an interval target as interval sets, matched by its numbers", () => {
    const exercise = (id: string, cardioTarget?: object) => ({
      id,
      date: "2026-12-01",
      revision: 1,
      entry: {
        kind: "exercise" as const,
        name: id,
        category: "cardio" as const,
        equipment: "",
        instructions: "",
        cardioTarget,
      },
    });
    const sets = coachIntervalSets([
      exercise("hills", { mode: "intervals", workSeconds: 90, restSeconds: 60, rounds: 8 }),
      exercise("steady", { mode: "countdown", minutes: 30 }),
      exercise("free"),
    ] as never);
    expect(sets.map(({ id }) => id)).toEqual(["hills"]);
    const hills = { mode: "intervals" as const, workSeconds: 90, restSeconds: 60, rounds: 8 };
    expect(coachMatchingIntervalSet(sets, hills)?.id).toBe("hills");
    expect(coachMatchingIntervalSet(sets, { ...hills, rounds: 6 })).toBeUndefined();
  });

  it("lists only the done runs on a route as its history", () => {
    const on = (record: CoachRunRecord, routeId: string): CoachRunRecord => ({
      ...record,
      entry: { ...record.entry, routeId },
    });
    const parkId = "1f6f8c8e-6a54-4f5e-9a3c-1c2d3e4f5a6b";
    const riverId = "2f6f8c8e-6a54-4f5e-9a3c-1c2d3e4f5a6b";
    const history = coachRouteHistory(
      [
        on(run("old", "2026-12-01", "completed"), parkId),
        on(run("next", "2026-12-20", "planned"), parkId),
        on(run("skipped", "2026-12-05", "skipped"), parkId),
        on(run("river", "2026-12-06", "completed"), riverId),
        run("none", "2026-12-07", "completed"),
      ],
      parkId,
    );
    expect(history.map(({ id }) => id)).toEqual(["skipped", "old"]);
  });

  it("splits planned runs at today and lists done runs latest first", () => {
    const schedule = coachRunSchedule(
      [
        run("later", "2026-12-14", "planned"),
        run("today", "2026-12-11", "planned"),
        run("missed", "2026-12-09", "planned"),
        run("skipped", "2026-12-08", "skipped"),
        run("done", "2026-12-10", "completed"),
      ],
      "2026-12-11",
    );
    expect(schedule.upcoming.map(({ id }) => id)).toEqual(["today", "later"]);
    expect(schedule.missed.map(({ id }) => id)).toEqual(["missed"]);
    expect(schedule.history.map(({ id }) => id)).toEqual(["done", "skipped"]);
  });

  it("summarizes a route by its recorded distance", () => {
    const points = [
      { latitude: 0, longitude: 0, timestamp: 1, startsSegment: true },
      { latitude: 0, longitude: 0.01, timestamp: 2, startsSegment: false },
    ];
    expect(
      coachRouteSummary({
        id: "r",
        date: "2026-12-11",
        revision: 2,
        entry: { kind: "route", name: "Park loop", route: { points }, notes: "" },
      }),
    ).toEqual({ id: "r", date: "2026-12-11", revision: 2, name: "Park loop", kilometers: 1.11 });
  });
});
