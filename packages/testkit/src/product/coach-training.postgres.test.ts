import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type {
  BotTemplateListing,
  CoachPayload,
  CoachRunPlan,
  RpcInput,
  RpcOutput,
  RpcPath,
} from "@rakazo/contracts";
import { COACH_ACTIVE_PLAN_ID, COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";

const easyRun: CoachRunPlan = {
  name: "Easy run",
  minutes: 30,
  kilometers: 5,
  intervals: null,
  notes: "",
};
const points = [
  { latitude: 51.5, longitude: -0.12, timestamp: 1_765_000_000_000, startsSegment: true },
  { latitude: 51.5, longitude: -0.11, timestamp: 1_765_000_300_000, startsSegment: false },
];
const trainingPlan = {
  kind: "plan",
  active: true,
  name: "Strength training",
  equipment: "Dumbbells",
  goal: "",
  days: [
    {
      name: "Day one",
      minutes: 30,
      exercises: [
        { exerciseId: "squat", exerciseName: "Squat", sets: 3, reps: 8, restSeconds: 60 },
      ],
    },
  ],
} satisfies CoachPayload;

describeIntegration("Coach training", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let outsideCookie: string;
  let botId: string;
  let outsideBotId: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-training-test-"));

  async function signup() {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-training-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach training test",
      }),
    });
    expect(res.status).toBeLessThan(400);
    return sessionCookieHeader(res);
  }

  function raw(path: RpcPath, input: unknown, cookie = ownerCookie) {
    return app.request(`/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin },
      body: JSON.stringify({ json: input }),
    });
  }

  async function rpc<P extends RpcPath>(
    path: P,
    input?: RpcInput<P>,
    cookie?: string,
  ): Promise<RpcOutput<P>> {
    const res = await raw(path, input ?? {}, cookie);
    const text = await res.text();
    expect(res.status, `${path}: ${text}`).toBe(200);
    return JSON.parse(text).json;
  }

  async function createCoach(cookie: string) {
    const templates: BotTemplateListing[] = await rpc("bots/templates", undefined, cookie);
    const template = templates.find((item) => item.id === COACH_TEMPLATE_ID)!;
    const { bot } = await rpc(
      "bots/createFromTemplate",
      { templateId: COACH_TEMPLATE_ID, version: template.version },
      cookie,
    );
    return bot.id;
  }

  function saveCardio(entry: Partial<Extract<CoachPayload, { kind: "cardio" }>> = {}) {
    return rpc("coach/save", {
      botId,
      id: randomUUID(),
      date: "2026-12-10",
      expectedRevision: 0,
      entry: {
        kind: "cardio",
        name: "Morning run",
        minutes: 28,
        kilometers: null,
        intervals: [],
        notes: "",
        ...entry,
      },
    });
  }

  function planRun(date: string, run: CoachRunPlan = easyRun) {
    return rpc("coach/training/planRun", {
      botId,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      run,
    });
  }

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      runtime: new ScriptedAgentRuntime(),
    });
    app = handles.app;
    ownerCookie = await signup();
    outsideCookie = await signup();
    botId = await createCoach(ownerCookie);
    outsideBotId = await createCoach(outsideCookie);
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("keeps guides private, rejects stale changes and remembers a removed link", async () => {
    const exerciseId = "press";
    const input = { botId, exerciseId };
    const guide = { video: "https://example.test/demo" };
    const result = await rpc("coach/saveGuide", { ...input, expectedRevision: 0, guide });
    expect(await rpc("coach/guide", input)).toEqual({ revision: 1, guide });
    expect(await rpc("coach/guide", { exerciseId, botId: outsideBotId }, outsideCookie)).toEqual({
      revision: 0,
      guide: {},
    });
    expect((await raw("coach/guide", input, outsideCookie)).status).toBe(404);
    expect(
      (await raw("coach/saveGuide", { ...input, expectedRevision: 0, guide: {} })).status,
    ).toBe(409);
    await rpc("coach/saveGuide", { ...input, expectedRevision: result.revision, guide: {} });
    expect(await rpc("coach/guide", input)).toEqual({ revision: 2, guide: {} });
  });

  it("keeps the latest version of a replaced plan in the owner's library once", async () => {
    const input = { botId, id: COACH_ACTIVE_PLAN_ID, date: "2026-12-10" };
    const initial = await rpc("coach/save", { ...input, expectedRevision: 0, entry: trainingPlan });
    const revised = { ...trainingPlan, goal: "Build strength" };
    const edited = await rpc("coach/save", {
      ...input,
      expectedRevision: initial.revision,
      entry: revised,
    });
    const replacement = {
      ...input,
      date: "2026-12-11",
      expectedRevision: edited.revision,
      entry: { ...trainingPlan, name: "Next training plan" },
      replacePlan: true as const,
    };
    const results = await Promise.all([
      rpc("coach/save", replacement),
      rpc("coach/save", replacement),
    ]);
    expect(results[0]).toEqual(results[1]);

    const { entries } = await rpc("coach/entries", { botId, kind: "plan" });
    const library = entries.filter(({ id }) => id !== COACH_ACTIVE_PLAN_ID);
    expect(library).toHaveLength(1);
    expect(library[0]).toMatchObject({
      date: edited.date,
      entry: { ...revised, active: false },
    });
    expect(
      await rpc("coach/entry", { botId: outsideBotId, id: library[0]!.id }, outsideCookie),
    ).toBeNull();
  });

  it("keeps the workout's training plan revision when the plan and workout are edited", async () => {
    const cookie = await signup();
    const botId = await createCoach(cookie);
    const plan = { botId, id: COACH_ACTIVE_PLAN_ID, date: "2026-12-10" };
    const active = await rpc(
      "coach/save",
      { ...plan, expectedRevision: 0, entry: trainingPlan },
      cookie,
    );
    const workout = {
      botId,
      id: randomUUID(),
      date: plan.date,
      expectedRevision: 0,
      fromTrainingPlan: { revision: active.revision, dayIndex: 0 },
      entry: {
        kind: "workout",
        name: "Day one",
        status: "in_progress",
        sets: [
          {
            exerciseId: "squat",
            exerciseName: "Squat",
            reps: 8,
            kg: null,
            done: false,
          },
        ],
      } satisfies CoachPayload,
    };
    const started = await rpc("coach/save", workout, cookie);
    await rpc(
      "coach/save",
      { ...plan, expectedRevision: active.revision, entry: { ...trainingPlan, name: "Edited" } },
      cookie,
    );
    const edited = await rpc(
      "coach/save",
      {
        botId,
        id: started.id,
        date: started.date,
        expectedRevision: started.revision,
        entry: { ...workout.entry, name: "Manual workout title" },
      },
      cookie,
    );
    expect(edited.entry).toMatchObject({
      name: "Manual workout title",
      trainingPlan: {
        name: trainingPlan.name,
        revision: active.revision,
        day: "Day one",
        dayIndex: 0,
      },
    });
  });

  it("plans a run, moves it, and refuses a stale move", async () => {
    const planned = await planRun("2026-12-12");
    expect(planned.entry).toEqual({ kind: "run_session", ...easyRun, status: "planned" });
    const move = { botId, id: planned.id, expectedRevision: planned.revision, date: "2026-12-13" };
    const moved = await rpc("coach/training/moveRun", move);
    expect(moved).toMatchObject({ date: "2026-12-13", revision: 2 });
    expect(await rpc("coach/training/moveRun", move)).toEqual(moved);
    expect((await raw("coach/training/moveRun", { ...move, date: "2026-12-14" })).status).toBe(409);
    const { runs } = await rpc("coach/training/runs", { botId });
    expect(runs.find(({ id }) => id === planned.id)).toEqual(moved);
  });

  it("leaves no extra cardio record when a second device completes a stale run", async () => {
    const planned = await planRun("2026-12-09");
    const change = { botId, id: planned.id, expectedRevision: planned.revision };
    await rpc("coach/training/moveRun", { ...change, date: "2026-12-11" });
    const cardio = {
      id: randomUUID(),
      date: planned.date,
      minutes: 25,
      kilometers: null,
      effort: null,
      notes: "",
    };
    const response = await raw("coach/training/completeRun", { ...change, done: { cardio } });
    expect(response.status).toBe(409);
    expect(await rpc("coach/entry", { botId, id: cardio.id })).toBeNull();
  });

  it("completes a run entered by hand, saving its cardio once and dating the run by it", async () => {
    const planned = await planRun("2026-12-09");
    const cardio = {
      id: randomUUID(),
      date: "2026-12-10",
      minutes: 32,
      kilometers: 5.2,
      effort: 6,
      notes: "",
    };
    const complete = {
      botId,
      id: planned.id,
      expectedRevision: planned.revision,
      done: { cardio },
    };
    const done = await rpc("coach/training/completeRun", complete);
    expect(done).toMatchObject({
      date: "2026-12-10",
      entry: { status: "completed", cardioId: cardio.id },
    });
    expect(await rpc("coach/training/completeRun", complete)).toEqual(done);
    expect(await rpc("coach/entry", { botId, id: cardio.id })).toMatchObject({
      date: "2026-12-10",
      revision: 1,
      entry: { kind: "cardio", name: easyRun.name, minutes: 32, kilometers: 5.2, effort: 6 },
    });
    expect(
      (await raw("coach/training/skipRun", { botId, id: planned.id, expectedRevision: 2 })).status,
    ).toBe(409);
  });

  it("completes a run with a recorded cardio and refuses to complete a skipped one", async () => {
    const cardio = await saveCardio();
    const planned = await planRun("2026-12-10");
    const done = await rpc("coach/training/completeRun", {
      botId,
      id: planned.id,
      expectedRevision: planned.revision,
      done: { cardioId: cardio.id },
    });
    expect(done.entry).toMatchObject({ status: "completed", cardioId: cardio.id });

    const missed = await planRun("2026-12-08");
    const skipped = await rpc("coach/training/skipRun", {
      botId,
      id: missed.id,
      expectedRevision: missed.revision,
    });
    expect(skipped.entry.status).toBe("skipped");
    expect(
      (
        await raw("coach/training/completeRun", {
          botId,
          id: missed.id,
          expectedRevision: skipped.revision,
          done: { cardioId: cardio.id },
        })
      ).status,
    ).toBe(409);
  });

  it("saves a recorded route, lists it without points, renames it and plans a run on it", async () => {
    const recorded = await saveCardio({ route: { points } });
    const id = randomUUID();
    const saved = await rpc("coach/training/saveRoute", {
      botId,
      id,
      cardioId: recorded.id,
      name: "River loop",
    });
    expect(saved.entry).toEqual({
      kind: "route",
      name: "River loop",
      route: { points },
      notes: "",
    });
    const renamed = await rpc("coach/training/renameRoute", {
      botId,
      id,
      expectedRevision: saved.revision,
      name: "Bridge loop",
    });
    const { routes } = await rpc("coach/training/routes", { botId });
    expect(routes).toContainEqual({
      id,
      date: recorded.date,
      revision: renamed.revision,
      name: "Bridge loop",
      kilometers: 0.69,
    });
    const onRoute = await planRun("2026-12-15", { ...easyRun, routeId: id });
    expect(onRoute.entry.routeId).toBe(id);

    await rpc("coach/remove", { botId, id, expectedRevision: renamed.revision });
    expect(await rpc("coach/training/route", { botId, id })).toBeNull();
    expect(
      (
        await raw("coach/training/planRun", {
          botId,
          id: randomUUID(),
          date: "2026-12-16",
          expectedRevision: 0,
          run: { ...easyRun, routeId: id },
        })
      ).status,
    ).toBe(404);
  });

  it("refuses to save a route from cardio that recorded none", async () => {
    const manual = await saveCardio();
    const save = { botId, id: randomUUID(), cardioId: manual.id, name: "Nowhere" };
    expect((await raw("coach/training/saveRoute", save)).status).toBe(400);
  });

  it("saves a timed set by its seconds and charts only loaded sets, for the owner alone", async () => {
    const set = {
      exerciseId: "plank",
      exerciseName: "Plank",
      reps: 0,
      kg: null as number | null,
      done: true,
    };
    const workout = (sets: (typeof set & { seconds?: number; plannedSeconds?: number })[]) => ({
      botId,
      id: randomUUID(),
      date: "2026-12-21",
      expectedRevision: 0,
      entry: { kind: "workout" as const, name: "Timed core", status: "complete" as const, sets },
    });
    expect((await raw("coach/save", workout([set]))).status).toBe(400);
    const saved = await rpc(
      "coach/save",
      workout([
        { ...set, seconds: 45, plannedSeconds: 60 },
        { exerciseId: "squat", exerciseName: "Squat", reps: 5, kg: 80, done: true },
      ]),
    );
    expect(saved.entry).toMatchObject({
      sets: [
        { reps: 0, seconds: 45, plannedSeconds: 60 },
        { reps: 5, kg: 80 },
      ],
    });
    const trends = await rpc("coach/training/workoutTrends", { botId });
    expect(trends.exercises.map(({ exerciseName }) => exerciseName)).toContain("Squat");
    expect(trends.exercises.map(({ exerciseName }) => exerciseName)).not.toContain("Plank");
    expect(trends.sessions).toContainEqual(expect.objectContaining({ workoutId: saved.id }));
    expect((await raw("coach/training/workoutTrends", { botId }, outsideCookie)).status).toBe(404);
  });

  it("filters the exercise catalog by equipment and every search word, a page at a time", async () => {
    const search = (query: string, offset = 0, equipment?: string) =>
      rpc("coach/catalog", { botId, query, offset, equipment });
    const curls = await search("curl dumbbell", 0, "dumbbell");
    expect(curls.exercises.length).toBeGreaterThan(0);
    for (const exercise of curls.exercises) {
      expect(exercise.equipment).toBe("dumbbell");
      expect(exercise.name.toLowerCase()).toContain("curl");
    }
    expect((await search("dumbbell curl", 0, "dumbbell")).exercises).toEqual(curls.exercises);
    const first = await search("");
    expect(first.nextOffset).toBe(30);
    const second = await search("", 30);
    const firstIds = new Set(first.exercises.map(({ id }) => id));
    expect(second.exercises.some(({ id }) => firstIds.has(id))).toBe(false);
  });

  it("keeps runs, routes and cardio to their owner", async () => {
    const planned = await planRun("2026-12-20");
    const recorded = await saveCardio({ route: { points } });
    const outsider = { botId: outsideBotId, id: planned.id, expectedRevision: planned.revision };
    expect((await raw("coach/training/skipRun", outsider, outsideCookie)).status).toBe(404);
    expect(
      (
        await raw(
          "coach/training/saveRoute",
          { botId: outsideBotId, id: randomUUID(), cardioId: recorded.id, name: "Taken" },
          outsideCookie,
        )
      ).status,
    ).toBe(404);
    expect((await rpc("coach/training/runs", { botId: outsideBotId }, outsideCookie)).runs).toEqual(
      [],
    );
    expect((await raw("coach/training/runs", { botId }, outsideCookie)).status).toBe(404);
  });
});
