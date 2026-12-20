import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdapterContext, AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type {
  Bot,
  BotTemplateListing,
  CoachPayload,
  CoachReminderChoices,
  CoachReportData,
  Routine,
  RpcInput,
  RpcOutput,
  RpcPath,
} from "@rakazo/contracts";
import {
  COACH_ACTIVE_PLAN_ID,
  COACH_PREFERENCES_RECORD_ID,
  COACH_REPORT_SOURCE_ID,
  COACH_TEMPLATE_ID,
  shownMessageBlocks,
} from "@rakazo/contracts";
import {
  addCoachFood,
  coachMealFromPlan,
  coachPlanRecipe,
  coachShoppingToggle,
  coachWorkoutVolume,
  defaultCoachReminders,
  emptyCoachMealItem,
  startCoachWorkout,
  wallClock,
} from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import {
  createDb,
  createRepos,
  readHistory,
  runAsSystem,
  runAsTenant,
  searchHistory,
} from "@rakazo/db";
import { checkPageSource } from "@rakazo/page-kit/validate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";
const date = "2026-12-09";
const summaryRequest = "Show the calories I have logged.";
const summaryTool = "show_coach_summary";
const planRequest = "Create a two-day training program.";
const planTool = "propose_coach_plan";
const logRequest = "Log the lentils I ate for lunch.";
const logTool = "propose_coach_meal";
const workoutLogRequest = "Log my set of eight push-ups.";
const workoutLogTool = "propose_coach_workout";
const twoCardRequest = "Draft a plan and log the lentils from lunch.";

class CoachTestRuntime extends ScriptedAgentRuntime {
  readonly offers = new Map<string, boolean>();
  /** The instructions of each bot's latest model run. */
  readonly instructions = new Map<string, string>();
  /** Every model run asked of this runtime, so a check can show it never needed one. */
  readonly requests: string[] = [];
  beforeSummary?: () => Promise<void>;

  override async *run(
    request: AgentRunRequest,
    context?: Partial<AdapterContext>,
  ): AsyncIterable<AgentRuntimeEvent> {
    this.requests.push(request.runId);
    this.instructions.set(request.botId, request.instructions);
    if (request.prompt.includes(twoCardRequest)) {
      const exercise = { exerciseName: "Push-up", sets: 3, reps: 8, restSeconds: 60 };
      yield {
        type: "tool",
        name: planTool,
        args: {
          name: "One-day program",
          goal: "Practice strength training",
          equipment: "Bodyweight",
          days: [{ name: "Full body", minutes: 30, exercises: [exercise] }],
        },
        executionId: `${request.runId}:plan`,
      };
      yield {
        type: "tool",
        name: logTool,
        args: {
          name: "Lunch",
          items: [
            { name: "Lentils", portion: "", kcal: 230, protein: null, carbs: null, fat: null },
          ],
        },
        executionId: `${request.runId}:log`,
      };
      yield { type: "done", text: "Review both drafts." };
      return;
    }
    if (request.prompt.includes(workoutLogRequest)) {
      yield {
        type: "tool",
        name: workoutLogTool,
        args: {
          name: "Bodyweight workout",
          sets: [{ exerciseName: "Push-up", reps: 8, kg: null }],
        },
        executionId: `${request.runId}:workout`,
      };
      yield { type: "done", text: "Review your workout before saving." };
      return;
    }
    if (request.prompt.includes(logRequest)) {
      if (!request.tools.some(({ name }) => name === logTool)) {
        yield { type: "done", text: "A reviewable log is unavailable." };
        return;
      }
      yield {
        type: "tool",
        name: logTool,
        args: {
          name: "Lunch",
          items: [
            { name: "Lentils", portion: "", kcal: null, protein: null, carbs: null, fat: null },
          ],
        },
        executionId: `${request.runId}:log`,
      };
      yield { type: "done", text: "Review your lunch before saving." };
      return;
    }
    if (request.prompt.includes(planRequest)) {
      const exercise = { exerciseName: "Push-up", sets: 3, reps: 8, restSeconds: 60 };
      yield {
        type: "tool",
        name: planTool,
        args: {
          name: "Two-day strength program",
          goal: "Practice strength training",
          equipment: "Bodyweight",
          days: [
            { name: "Upper body", minutes: 30, exercises: [exercise] },
            { name: "Full body", minutes: 35, exercises: [exercise] },
          ],
        },
        executionId: `${request.runId}:plan`,
      };
      yield { type: "done", text: "Your draft is ready to review." };
      return;
    }
    if (!request.prompt.includes(summaryRequest)) {
      yield* super.run(request, context);
      return;
    }
    this.offers.set(
      request.botId,
      request.tools.some(({ name }) => name === summaryTool),
    );
    await this.beforeSummary?.();
    yield {
      type: "tool",
      name: summaryTool,
      args: { date, view: "nutrition" },
      executionId: `${request.runId}:summary`,
    };
    yield { type: "done", text: "Here is your summary." };
  }
}

describeIntegration("Coach", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let outsideCookie: string;
  let bot: Bot;
  let outsider: { userId: string; spaceId: string };
  let owner: { userId: string; spaceId: string };
  const runtime = new CoachTestRuntime();
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-test-"));

  async function signup() {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach test",
      }),
    });
    expect(res.status).toBeLessThan(400);
    return sessionCookieHeader(res);
  }

  function raw(path: RpcPath, input: unknown, cookie = ownerCookie, spaceId?: string) {
    return app.request(`/rpc/${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin,
        ...(spaceId ? { "x-rakazo-space-id": spaceId } : {}),
      },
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

  async function save(entry: CoachPayload, id: string = randomUUID(), expectedRevision = 0) {
    return rpc("coach/save", { botId: bot.id, date, entry, id, expectedRevision });
  }

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      runtime,
    });
    app = handles.app;
    ownerCookie = await signup();
    outsideCookie = await signup();
    owner = await rpc("me");
    outsider = await rpc("me", undefined, outsideCookie);
    const templates: BotTemplateListing[] = await rpc("bots/templates");
    const template = templates.find((item) => item.id === COACH_TEMPLATE_ID);
    expect(template).toMatchObject({ name: "Coach", botId: null });
    ({ bot } = await rpc("bots/createFromTemplate", {
      templateId: COACH_TEMPLATE_ID,
      version: template!.version,
    }));
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  async function sendCoachMessage(botId: string, text: string) {
    const { runId } = await rpc("threads/send", { botId, text });
    const db = asSystem(handles.prisma);
    await vi.waitFor(
      async () => {
        expect(
          await db.run.findUnique({ where: { id: runId! }, select: { status: true } }),
        ).toEqual({ status: "completed" });
      },
      { timeout: 10_000 },
    );
    return (await rpc("threads/get", { botId })).messages;
  }

  async function askForSummary(botId: string) {
    return (await sendCoachMessage(botId, summaryRequest)).flatMap(({ blocks }) => blocks);
  }

  it("counts a planned recipe only after its portion is confirmed", async () => {
    const botId = bot.id;
    const planDate = "2026-12-20";
    const recipe = {
      kind: "recipe",
      name: "Lentil soup",
      servings: 4,
      instructions: "Simmer until tender.",
      items: [{ name: "Lentils", portion: "400 g", kcal: 640, protein: 36, carbs: null, fat: 8 }],
    } satisfies CoachPayload;
    const savedRecipe = await save(recipe);
    const planned = await rpc("coach/save", {
      botId,
      date: planDate,
      id: randomUUID(),
      expectedRevision: 0,
      entry: {
        ...coachPlanRecipe(savedRecipe.id, recipe),
        servings: 1.5,
        name: "Untrusted snapshot",
        prepared: true,
      },
    });
    if (planned.entry.kind !== "planned_meal") throw new Error("Expected a planned meal");
    expect(planned.entry).toMatchObject({
      name: recipe.name,
      servings: 1.5,
      prepared: true,
      instructions: recipe.instructions,
    });
    expect(await rpc("coach/today", { botId, date: planDate })).toMatchObject({
      meals: 0,
      kcal: 0,
    });
    await save({ ...recipe, servings: 8 }, savedRecipe.id, savedRecipe.revision);

    const meal = coachMealFromPlan(planned.entry);
    expect(meal.items[0]).toMatchObject({ kcal: 240, protein: 13.5, carbs: null, fat: 3 });
    const confirmation = {
      botId,
      date: planDate,
      id: randomUUID(),
      expectedRevision: 0,
      entry: meal,
      fromPlan: { id: planned.id, revision: planned.revision },
    };
    const logged = await rpc("coach/save", confirmation);
    expect(await rpc("coach/save", confirmation)).toEqual(logged);
    expect((await raw("coach/save", { ...confirmation, id: randomUUID() })).status).toBe(409);
    expect(await rpc("coach/today", { botId, date: planDate })).toMatchObject({
      meals: 1,
      kcal: 240,
    });

    await rpc("coach/remove", { botId, id: logged.id, expectedRevision: logged.revision });
    const { entries } = await rpc("coach/entries", {
      botId,
      kind: "planned_meal",
      from: planDate,
      through: planDate,
    });
    expect(entries[0]?.entry).toMatchObject({ prepared: true });
    expect(entries[0]?.entry).not.toHaveProperty("loggedMealId");
    expect(await rpc("coach/today", { botId, date: planDate })).toMatchObject({ meals: 0 });
  });

  it("keeps a purchase and pantry stock separate from nutrition and from other members", async () => {
    const botId = bot.id;
    const date = "2026-12-21";
    const shopping = {
      kind: "shopping_item",
      name: "Lentils",
      quantity: 500,
      unit: "g",
      purchased: false,
    } satisfies CoachPayload;
    const purchase = await rpc("coach/save", {
      botId,
      date,
      id: randomUUID(),
      expectedRevision: 0,
      entry: shopping,
    });
    const checked = await rpc("coach/save", coachShoppingToggle(botId, purchase));
    expect(checked.entry).toEqual({ ...shopping, purchased: true });
    expect(await rpc("coach/entries", { botId, kind: "pantry_item" })).toMatchObject({
      entries: [],
    });
    const stock = await rpc("coach/save", {
      botId,
      date,
      id: randomUUID(),
      expectedRevision: 0,
      entry: {
        kind: "pantry_item",
        name: "Lentils",
        quantity: 500,
        unit: "g",
        expiresOn: "2027-01-31",
      },
    });
    expect(await rpc("coach/entries", { botId, kind: "pantry_item" })).toMatchObject({
      entries: [stock],
    });
    expect((await raw("coach/entries", { botId, kind: "pantry_item" }, outsideCookie)).status).toBe(
      404,
    );
    expect(await rpc("coach/today", { botId, date })).toMatchObject({ meals: 0, kcal: 0 });
  });

  it("opens the model-free starter plan with catalog exercises and no saved records", async () => {
    const botId = bot.id;
    const draft = await rpc("coach/starterPlan", { botId });
    expect(draft.entry).toMatchObject({ active: false, equipment: "Bodyweight" });
    expect(draft.entry.days).toHaveLength(2);
    const catalog = await rpc("coach/catalog", { botId, query: "push-up (wall)", offset: 0 });
    const exercise = catalog.exercises.find(({ name }) => name === "push-up (wall)");
    expect(exercise).toBeDefined();
    expect(draft.entry.days[0]?.exercises).toContainEqual(
      expect.objectContaining({ exerciseId: exercise?.id }),
    );
    expect(await rpc("coach/entries", { botId, kind: "plan" })).toMatchObject({ entries: [] });
  });

  it("keeps plan preferences private and rejects a stale edit after saving", async () => {
    const botId = bot.id;
    const preferences = { goal: "Build a routine", equipment: "Dumbbells", days: 4, minutes: 25 };
    const input = { botId, preferences, expectedRevision: 0 };
    expect(await rpc("coach/preferences", { botId })).toBeNull();
    const saved = await rpc("coach/savePreferences", input);
    expect(saved).toEqual({ preferences, revision: 1 });
    expect(await rpc("coach/savePreferences", input)).toEqual(saved);
    expect(await rpc("coach/preferences", { botId })).toEqual(saved);
    expect((await raw("coach/preferences", { botId }, outsideCookie)).status).toBe(404);
    expect(
      (await raw("coach/savePreferences", { ...input, preferences: { ...preferences, days: 2 } }))
        .status,
    ).toBe(409);
  });

  it("opens a chat proposal as an editable plan and keeps it inactive until confirmed", async () => {
    const botId = bot.id;
    const messages = await sendCoachMessage(botId, planRequest);
    const message = messages.find(({ blocks }) => blocks.some(({ kind }) => kind === "coach_plan"));
    expect(message).toBeDefined();
    const input = { botId, messageId: message!.id };
    expect(await rpc("coach/activePlan", { botId })).toBeNull();
    expect(await rpc("coach/entries", { botId, kind: "plan" })).toMatchObject({ entries: [] });
    const review = await rpc("coach/reviewPlan", input);
    expect(review.entry.days.map(({ name }) => name)).toEqual(["Upper body", "Full body"]);
    expect((await raw("coach/reviewPlan", input, outsideCookie)).status).toBe(404);

    const saved = await save({ ...review.entry, name: "My reviewed program" }, review.id);
    expect(await rpc("coach/reviewPlan", input)).toEqual({ ...saved, status: "saved" });
    const activated = await rpc("coach/save", {
      botId,
      date,
      id: COACH_ACTIVE_PLAN_ID,
      expectedRevision: 0,
      entry: { ...review.entry, active: true },
      draft: { messageId: message!.id },
    });
    expect(await rpc("coach/activePlan", { botId })).toEqual(activated);
    expect(await rpc("coach/reviewPlan", input)).toEqual({ ...activated, status: "saved" });
    await rpc("coach/remove", { botId, id: saved.id, expectedRevision: saved.revision });
    await rpc("coach/remove", { botId, id: activated.id, expectedRevision: activated.revision });
  });

  async function proposePlan(botId: string) {
    const messages = await sendCoachMessage(botId, planRequest);
    const message = messages.findLast(({ blocks }) =>
      blocks.some(({ kind }) => kind === "coach_plan"),
    );
    if (!message) throw new Error("Expected a plan draft");
    const review = await rpc("coach/reviewPlan", { botId, messageId: message.id });
    return { botId, messageId: message.id, entry: review.entry };
  }
  function activatePlan(
    draft: Awaited<ReturnType<typeof proposePlan>>,
    name: string,
    expectedRevision: number,
  ) {
    return raw("coach/save", {
      botId: draft.botId,
      date,
      id: COACH_ACTIVE_PLAN_ID,
      expectedRevision,
      entry: { ...draft.entry, name, active: true },
      draft: { messageId: draft.messageId },
    });
  }

  it("keeps a plan receipt on the plan it activated after another plan replaces it", async () => {
    const botId = bot.id;
    const proposePlanHere = () => proposePlan(botId);
    const activate = async (
      draft: Awaited<ReturnType<typeof proposePlan>>,
      name: string,
      expectedRevision: number,
    ) => {
      const response = await activatePlan(draft, name, expectedRevision);
      expect(response.status).toBe(200);
      return ((await response.json()) as { json: RpcOutput<"coach/save"> }).json;
    };

    const a = await proposePlanHere();
    const planA = await activate(a, "Plan A", 0);
    const b = await proposePlanHere();
    let active = await activate(
      { ...b, entry: { ...b.entry, days: b.entry.days.slice(0, 1) } },
      "Plan B",
      planA.revision,
    );
    try {
      expect(planA.entry.kind === "plan" && planA.entry.days).toHaveLength(2);
      expect(await rpc("coach/reviewPlan", { botId, messageId: a.messageId })).toEqual({
        ...planA,
        status: "superseded",
      });
      expect(await rpc("coach/reviewPlan", { botId, messageId: b.messageId })).toEqual({
        ...active,
        status: "saved",
      });
      expect(await rpc("coach/activePlan", { botId })).toEqual(active);

      const repointed = await raw("coach/save", {
        botId,
        date,
        id: COACH_ACTIVE_PLAN_ID,
        expectedRevision: active.revision,
        entry: { ...active.entry, name: "Plan A again" },
        draft: { messageId: a.messageId },
      });
      expect(repointed.status).toBe(409);

      if (active.entry.kind !== "plan") throw new Error("Expected the active plan");
      active = await save(
        { ...active.entry, name: "Plan B edited" },
        COACH_ACTIVE_PLAN_ID,
        active.revision,
      );
      expect(await rpc("coach/reviewPlan", { botId, messageId: a.messageId })).toEqual({
        ...planA,
        status: "superseded",
      });
      expect(await rpc("coach/reviewPlan", { botId, messageId: b.messageId })).toMatchObject({
        entry: { name: "Plan B", days: [{ name: "Upper body" }] },
        status: "superseded",
      });
      expect(await rpc("coach/activePlan", { botId })).toMatchObject({
        entry: { name: "Plan B edited" },
      });
    } finally {
      await rpc("coach/remove", {
        botId,
        id: COACH_ACTIVE_PLAN_ID,
        expectedRevision: active.revision,
      });
    }
  });

  it("keeps a meal proposal private and updates Today only after the reviewed draft is saved", async () => {
    const botId = bot.id;
    const messages = await sendCoachMessage(botId, logRequest);
    const message = messages.find(({ blocks }) => blocks.some(({ kind }) => kind === "coach_log"));
    expect(message).toBeDefined();
    const input = { botId, messageId: message!.id };
    expect((await raw("coach/reviewLog", input, outsideCookie)).status).toBe(404);
    expect(await rpc("coach/today", { botId, date })).toMatchObject({ meals: 0, kcal: 0 });
    const review = await rpc("coach/reviewLog", input);
    expect(review).toMatchObject({ revision: 0, entry: { kind: "meal", source: "text_estimate" } });
    if (review.entry.kind !== "meal") throw new Error("Expected a meal draft");
    const saved = await save(
      {
        ...review.entry,
        items: review.entry.items.map((item) => ({ ...item, portion: "1 cup", kcal: 230 })),
      },
      review.id,
    );
    try {
      expect(await rpc("coach/reviewLog", input)).toEqual({ ...saved, status: "saved" });
      expect(await rpc("coach/today", { botId, date })).toMatchObject({ meals: 1, kcal: 230 });
    } finally {
      await rpc("coach/remove", { botId, id: saved.id, expectedRevision: saved.revision });
    }
  });

  async function proposeMeal(botId: string) {
    const messages = await sendCoachMessage(botId, logRequest);
    const message = messages.findLast(({ blocks }) =>
      blocks.some(({ kind }) => kind === "coach_log"),
    );
    if (!message) throw new Error("Expected a meal draft");
    const review = await rpc("coach/reviewLog", { botId, messageId: message.id });
    if (review.entry.kind !== "meal") throw new Error("Expected a meal draft");
    const meal = {
      ...review.entry,
      items: review.entry.items.map((item) => ({ ...item, kcal: 230 })),
    };
    return { messageId: message.id, id: review.id, meal };
  }

  it("dates a chat meal by when it was reported unless the person said another day or time", async () => {
    const botId = bot.id;
    const db = asSystem(handles.prisma);
    const before = await db.user.findUniqueOrThrow({
      where: { id: owner.userId },
      select: { timezone: true },
    });
    await db.user.update({ where: { id: owner.userId }, data: { timezone: "Asia/Tokyo" } });
    const { messageId } = await proposeMeal(botId);
    const { messages } = await rpc("threads/get", { botId });
    const blocks = messages.find(({ id }) => id === messageId)?.blocks ?? [];
    const meal = (proposal: object) =>
      db.message.update({
        where: { id: messageId },
        data: {
          createdAt: new Date("2026-12-09T23:40:00Z"),
          blocks: blocks.map((block) =>
            block.kind === "coach_log"
              ? { ...block, proposal: { ...block.proposal, ...proposal } }
              : block,
          ),
        },
      });
    const review = async () => {
      const { date, entry } = await rpc("coach/reviewLog", { botId, messageId });
      return { date, time: entry.kind === "meal" ? entry.time : "not a meal" };
    };
    try {
      await meal({});
      expect(await review()).toEqual({ date: "2026-12-10", time: "08:40" });
      await meal({ date: "2026-12-08" });
      expect(await review()).toEqual({ date: "2026-12-08", time: undefined });
      await meal({ date: "2026-12-08", time: "19:15" });
      expect(await review()).toEqual({ date: "2026-12-08", time: "19:15" });
    } finally {
      await db.user.update({ where: { id: owner.userId }, data: before });
    }
  });

  async function draftOutcome(botId: string, messageId: string) {
    const { messages } = await rpc("threads/get", { botId });
    const block = messages
      .find(({ id }) => id === messageId)
      ?.blocks.find((entry) => entry.kind === "coach_log" || entry.kind === "coach_plan");
    return block && "outcome" in block ? block.outcome : undefined;
  }

  it("records a receipt on the chat draft that follows a correction and a deletion", async () => {
    const botId = bot.id;
    const { messageId, id, meal } = await proposeMeal(botId);
    const confirm = (entry: CoachPayload, expectedRevision: number, cookie?: string) =>
      raw("coach/save", { botId, date, id, expectedRevision, entry, draft: { messageId } }, cookie);
    expect((await confirm(meal, 0, outsideCookie)).status).toBe(404);
    const [first, retry] = await Promise.all([confirm(meal, 0), confirm(meal, 0)]);
    expect([first.status, retry.status]).toEqual([200, 200]);
    expect(await draftOutcome(botId, messageId)).toMatchObject({
      status: "saved",
      recordId: id,
      revision: 1,
      date,
    });
    expect(await rpc("coach/reviewLog", { botId, messageId })).toMatchObject({
      status: "saved",
      revision: 1,
    });
    expect(await rpc("coach/cancelDraft", { botId, messageId })).toEqual({ status: "saved" });

    const corrected = { ...meal, name: "Corrected lunch" };
    expect((await confirm(corrected, 1)).status).toBe(200);
    expect(await draftOutcome(botId, messageId)).toMatchObject({ status: "saved", revision: 2 });
    expect(await rpc("coach/reviewLog", { botId, messageId })).toMatchObject({
      status: "saved",
      revision: 2,
      entry: { name: "Corrected lunch" },
    });

    await rpc("coach/remove", { botId, id, expectedRevision: 2 });
    expect(await rpc("coach/reviewLog", { botId, messageId })).toMatchObject({
      status: "removed",
      revision: 0,
    });
  });

  it("leaves the active plan alone when an expired chat plan tries to replace it", async () => {
    const botId = bot.id;
    const current = await activatePlan(await proposePlan(botId), "Current plan", 0);
    expect(current.status).toBe(200);
    const active = ((await current.json()) as { json: RpcOutput<"coach/save"> }).json;
    const stale = await proposePlan(botId);
    await asSystem(handles.prisma).message.update({
      where: { id: stale.messageId },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) },
    });
    try {
      expect((await activatePlan(stale, "Expired plan", active.revision)).status).toBe(409);
      expect(await rpc("coach/activePlan", { botId })).toEqual(active);
      expect(await rpc("coach/reviewPlan", { botId, messageId: stale.messageId })).toMatchObject({
        status: "expired",
      });
    } finally {
      await rpc("coach/remove", {
        botId,
        id: COACH_ACTIVE_PLAN_ID,
        expectedRevision: active.revision,
      });
    }
  });

  it("does not match a deleted plan's receipt to a plan activated in its place", async () => {
    const botId = bot.id;
    const first = await proposePlan(botId);
    const deleted = (
      (await (await activatePlan(first, "Deleted plan", 0)).json()) as {
        json: RpcOutput<"coach/save">;
      }
    ).json;
    await rpc("coach/remove", {
      botId,
      id: COACH_ACTIVE_PLAN_ID,
      expectedRevision: deleted.revision,
    });
    const second = await proposePlan(botId);
    const replacement = await activatePlan(second, "Replacement plan", 0);
    expect(replacement.status).toBe(200);
    const active = ((await replacement.json()) as { json: RpcOutput<"coach/save"> }).json;
    try {
      expect(active.revision).toBe(deleted.revision);
      expect(await rpc("coach/reviewPlan", { botId, messageId: first.messageId })).toMatchObject({
        status: "superseded",
        entry: { name: "Deleted plan" },
      });
      expect(await rpc("coach/reviewPlan", { botId, messageId: second.messageId })).toMatchObject({
        status: "saved",
        entry: { name: "Replacement plan" },
      });
      expect((await activatePlan(first, "Deleted plan again", active.revision)).status).toBe(409);
      expect(await rpc("coach/activePlan", { botId })).toEqual(active);
    } finally {
      await rpc("coach/remove", {
        botId,
        id: COACH_ACTIVE_PLAN_ID,
        expectedRevision: active.revision,
      });
    }
  });

  it("acts only on the named card when one message holds a plan and a meal draft", async () => {
    const botId = bot.id;
    const messages = await sendCoachMessage(botId, twoCardRequest);
    const message = messages.findLast(({ blocks }) =>
      blocks.some(({ kind }) => kind === "coach_plan"),
    );
    const planCard = message?.blocks.find((block) => block.kind === "coach_plan");
    const logCard = message?.blocks.find((block) => block.kind === "coach_log");
    if (!message || planCard?.kind !== "coach_plan" || logCard?.kind !== "coach_log")
      throw new Error("Expected a plan and a meal card in one message");
    const messageId = message.id;
    const plan = { botId, messageId, draftId: planCard.id };
    const log = { botId, messageId, draftId: logCard.id };
    const cards = async () => {
      const { messages: current } = await rpc("threads/get", { botId });
      const blocks = current.find(({ id }) => id === messageId)?.blocks ?? [];
      return Object.fromEntries(
        blocks.flatMap((block) =>
          block.kind === "coach_plan" || block.kind === "coach_log"
            ? [[block.id, block.outcome?.status ?? "none"]]
            : [],
        ),
      );
    };

    // Without the card id, a message with two drafts is refused rather than guessed.
    expect((await raw("coach/reviewLog", { botId, messageId })).status).toBe(404);
    expect((await raw("coach/cancelDraft", { botId, messageId })).status).toBe(404);
    expect(await rpc("coach/reviewLog", log)).toMatchObject({ status: "open" });
    expect(await rpc("coach/reviewPlan", plan)).toMatchObject({ status: "open" });

    const meal = (await rpc("coach/reviewLog", log)).entry;
    const save = (draft: { messageId: string; draftId?: string }) =>
      raw("coach/save", {
        botId,
        date,
        id: logCard.id,
        expectedRevision: 0,
        entry: meal,
        draft,
      });
    expect((await save({ messageId, draftId: planCard.id })).status).toBe(400);
    expect((await save({ messageId })).status).toBe(404);
    expect((await save({ messageId, draftId: logCard.id })).status).toBe(200);
    try {
      expect(await cards()).toEqual({ [planCard.id]: "none", [logCard.id]: "saved" });
      expect(await rpc("coach/reviewPlan", plan)).toMatchObject({ status: "open", revision: 0 });

      expect(await rpc("coach/cancelDraft", plan)).toEqual({ status: "cancelled" });
      expect(await cards()).toEqual({ [planCard.id]: "cancelled", [logCard.id]: "saved" });
      expect(await rpc("coach/reviewLog", log)).toMatchObject({ status: "saved", revision: 1 });
      expect(await rpc("coach/reviewPlan", plan)).toMatchObject({ status: "cancelled" });
      expect(await rpc("coach/entry", { botId, id: planCard.id })).toBeNull();
    } finally {
      await rpc("coach/remove", { botId, id: logCard.id, expectedRevision: 1 });
    }
  });

  it("saves nothing from a discarded or expired chat draft", async () => {
    const botId = bot.id;
    const discarded = await proposeMeal(botId);
    expect(await rpc("coach/cancelDraft", { botId, messageId: discarded.messageId })).toEqual({
      status: "cancelled",
    });
    expect(
      (
        await raw("coach/save", {
          botId,
          date,
          id: discarded.id,
          expectedRevision: 0,
          entry: discarded.meal,
          draft: { messageId: discarded.messageId },
        })
      ).status,
    ).toBe(409);
    expect(await rpc("coach/reviewLog", { botId, messageId: discarded.messageId })).toMatchObject({
      status: "cancelled",
    });

    const stale = await proposeMeal(botId);
    await asSystem(handles.prisma).message.update({
      where: { id: stale.messageId },
      data: { createdAt: new Date(Date.now() - 8 * 24 * 60 * 60_000) },
    });
    expect(await rpc("coach/reviewLog", { botId, messageId: stale.messageId })).toMatchObject({
      status: "expired",
    });
    expect(
      (
        await raw("coach/save", {
          botId,
          date,
          id: stale.id,
          expectedRevision: 0,
          entry: stale.meal,
          draft: { messageId: stale.messageId },
        })
      ).status,
    ).toBe(409);
    const db = asSystem(handles.prisma);
    expect(
      await db.coachRecord.count({
        where: { recordId: { in: [discarded.id, stale.id] } },
      }),
    ).toBe(0);
  });

  it("opens a completed-set proposal as a workout draft", async () => {
    const botId = bot.id;
    const messages = await sendCoachMessage(botId, workoutLogRequest);
    const message = messages.find(({ blocks }) =>
      blocks.some((block) => block.kind === "coach_log" && block.proposal.kind === "workout"),
    );
    expect(message).toBeDefined();
    expect(await rpc("coach/reviewLog", { botId, messageId: message!.id })).toMatchObject({
      revision: 0,
      entry: {
        kind: "workout",
        status: "complete",
        sets: [{ exerciseName: "Push-up", done: true, reps: 8, kg: null }],
      },
    });
  });

  it("says what a draft card is for clients too old to show it", async () => {
    const messages = await sendCoachMessage(bot.id, workoutLogRequest);
    const message = messages.find(({ blocks }) =>
      blocks.some((block) => block.kind === "coach_log" && block.proposal.kind === "workout"),
    );
    expect(message!.blocks.at(-1)).toEqual({
      kind: "text",
      text: "Your workout is ready to review.",
      fallback: true,
    });
  });

  it("binds a saved report's figures for its owner at each open and keeps them out of the page", async () => {
    const day = (n: number) => `2026-11-0${n}`;
    const saveOn = (on: string, entry: CoachPayload) =>
      rpc("coach/save", { botId: bot.id, date: on, entry, id: randomUUID(), expectedRevision: 0 });
    const item = (name: string, kcal: number | null) => ({
      name,
      portion: "",
      kcal,
      protein: null,
      carbs: null,
      fat: null,
    });
    const oats = await saveOn(day(1), {
      kind: "meal",
      name: "Report oats",
      source: "manual",
      items: [item("Report oats", 410), item("Unweighed extra", null)],
    });
    const stew = await saveOn(day(3), {
      kind: "meal",
      name: "Report stew",
      source: "text_estimate",
      items: [item("Report stew", 650)],
    });
    const steps = [
      await saveOn(day(1), { kind: "steps", steps: 4000, source: "ios" }),
      await saveOn(day(1), { kind: "steps", steps: 9000, source: "android" }),
    ];
    const labels = {
      metric: "Calories",
      unit: "kcal",
      total: "Total",
      average: "Daily average",
      entries: "Entries",
      date: "Date",
      entry: "Entry",
      empty: "Nothing recorded",
      partial: "Some items have no value.",
    };
    const report = (metric: "kcal" | "steps", through: string) =>
      rpc("coach/saveReport", {
        botId: bot.id,
        title: "Report",
        metric,
        from: day(1),
        through,
        labels,
      });
    const db = asSystem(handles.prisma);
    try {
      const { pageId } = await report("kcal", day(3));
      const page = await rpc("pages/get", { pageId });
      expect(page).toMatchObject({ ownerOnly: true, botId: null, groupId: null });
      // A day with nothing logged stays in the series; a meal with an unknown item marks its day,
      // and an estimated meal marks its day and entry as Today does.
      expect(page.sources?.[COACH_REPORT_SOURCE_ID]).toEqual({
        value: {
          labels,
          from: day(1),
          through: day(3),
          total: 1060,
          average: 530,
          days: [
            { date: day(1), value: 410, partial: true, estimated: false },
            { date: day(2), value: null, partial: false, estimated: false },
            { date: day(3), value: 650, partial: false, estimated: true },
          ],
          botId: bot.id,
          entries: [
            {
              id: stew.id,
              date: day(3),
              name: "Report stew",
              value: 650,
              partial: false,
              estimated: true,
            },
            {
              id: oats.id,
              date: day(1),
              name: "Report oats",
              value: 410,
              partial: true,
              estimated: false,
            },
          ],
        },
      });
      const stored = await db.pageVersion.findFirstOrThrow({ where: { pageId } });
      expect(checkPageSource(stored.source).ok).toBe(true);
      for (const figure of ["410", "650", "Report oats", "Report stew"])
        expect(stored.source + stored.code).not.toContain(figure);

      // Steps read as Today does: one source a day, the newest.
      const stepsReport = await report("steps", day(1));
      const today = await rpc("coach/today", { botId: bot.id, date: day(1) });
      const stepsPage = await rpc("pages/get", { pageId: stepsReport.pageId });
      expect(stepsPage.sources?.[COACH_REPORT_SOURCE_ID]).toMatchObject({
        value: {
          days: [{ date: day(1), value: today.steps }],
          entries: [{ id: steps[1]!.id, value: 9000 }],
        },
      });

      expect((await raw("pages/get", { pageId }, outsideCookie)).status).toBe(404);
      for (const visibility of ["link", "people"])
        expect((await raw("pages/setVisibility", { pageId, visibility })).status).toBe(403);
      await rpc("pages/remove", { pageId });
      expect(await db.coachRecord.count({ where: { recordId: `report:${pageId}` } })).toBe(0);
      await rpc("pages/remove", { pageId: stepsReport.pageId });
    } finally {
      for (const entry of [oats, stew, ...steps])
        await rpc("coach/remove", {
          botId: bot.id,
          id: entry.id,
          expectedRevision: entry.revision,
        });
    }
  });

  it("opens a report's record through its owner's Coach and nothing else", async () => {
    const meal = await save({
      kind: "meal",
      name: "Drill-down soup",
      source: "manual",
      items: [{ name: "Soup", portion: "", kcal: 300, protein: null, carbs: null, fat: null }],
    });
    const { pageId } = await rpc("coach/saveReport", {
      botId: bot.id,
      title: "Report",
      metric: "kcal",
      from: date,
      through: date,
      labels: {
        metric: "Calories",
        unit: "kcal",
        total: "Total",
        average: "Daily average",
        entries: "Entries",
        date: "Date",
        entry: "Entry",
        empty: "Nothing recorded",
        partial: "Some items have no value.",
      },
    });
    try {
      const page = await rpc("pages/get", { pageId });
      const opened = ((page.sources ?? {})[COACH_REPORT_SOURCE_ID] as { value: CoachReportData })
        .value;
      expect(opened.entries.map(({ id }) => id)).toContain(meal.id);
      expect(await rpc("coach/entry", { botId: opened.botId!, id: meal.id })).toEqual(meal);
      // The report's own selector is not an entry, and another person's Coach access is refused.
      expect(await rpc("coach/entry", { botId: bot.id, id: `report:${pageId}` })).toBeNull();
      expect((await raw("coach/entry", { botId: bot.id, id: meal.id }, outsideCookie)).status).toBe(
        404,
      );
    } finally {
      await rpc("pages/remove", { pageId });
      await rpc("coach/remove", { botId: bot.id, id: meal.id, expectedRevision: meal.revision });
    }
    expect(await rpc("coach/entry", { botId: bot.id, id: meal.id })).toBeNull();
  });

  it("shows a reference to authorized nutrition in a Coach reply without copying meal data", async () => {
    const name = "Private chat summary test meal";
    const entry = await save({
      kind: "meal",
      name,
      source: "manual",
      items: [{ name, portion: "", kcal: 723, protein: null, carbs: null, fat: null }],
    });
    try {
      const blocks = await askForSummary(bot.id);
      expect(runtime.offers.get(bot.id)).toBe(true);
      expect(blocks.filter(({ kind }) => kind === "coach_summary")).toEqual([
        { kind: "coach_summary", view: "nutrition", date },
      ]);
      expect(JSON.stringify(blocks)).not.toContain(name);
      expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({ kcal: 723 });
    } finally {
      await rpc("coach/remove", { botId: bot.id, id: entry.id, expectedRevision: entry.revision });
    }
  });

  it("says what a summary card is for clients too old to show it", async () => {
    const blocks = await askForSummary(bot.id);
    expect(blocks.at(-1)).toEqual({
      kind: "text",
      text: "Your nutrition summary is ready.",
      fallback: true,
    });
  });

  it("keeps private Coach messages out of another agent's history search and direct reads", async () => {
    const db = asSystem(handles.prisma);
    await askForSummary(bot.id);
    const thread = await db.thread.findFirstOrThrow({
      where: { botId: bot.id, userId: owner.userId },
    });
    const scope = {
      spaceId: owner.spaceId,
      threadId: thread.id,
      botId: bot.id,
      allowMyChats: true,
    };
    const query = "calories";
    const own = await searchHistory(db, scope, { query });
    expect(own.messages.length).toBeGreaterThan(0);
    const ordinary = await rpc("bots/create", { name: "Helper", instructions: "Help with tasks." });
    const other = { ...scope, botId: ordinary.id, threadId: randomUUID() };
    expect(
      (await searchHistory(db, other, { query, scope: "my_chats", botId: bot.id })).messages,
    ).toEqual([]);
    const anchor = { threadId: thread.id, messageId: own.messages[0]!.messageId };
    expect((await readHistory(db, scope, anchor)).messages.length).toBeGreaterThan(0);
    expect((await readHistory(db, other, anchor)).messages).toEqual([]);
  });

  it("refuses a summary call emitted by the runtime in an ordinary bot chat", async () => {
    const ordinary = await rpc("bots/create", {
      name: "Ordinary bot",
      instructions: "Answer the user.",
    });
    const blocks = await askForSummary(ordinary.id);
    expect(runtime.offers.get(ordinary.id)).toBe(false);
    expect(blocks.some(({ kind }) => kind === "coach_summary")).toBe(false);
  });

  it("refuses a summary after the Space becomes shared during the turn", async () => {
    const resume = deferred<void>();
    const offered = deferred<void>();
    runtime.beforeSummary = () => {
      offered.resolve();
      return resume.promise;
    };
    const db = asSystem(handles.prisma);
    const previousCount = (await rpc("threads/get", { botId: bot.id })).messages
      .flatMap(({ blocks }) => blocks)
      .filter(({ kind }) => kind === "coach_summary").length;
    const pending = askForSummary(bot.id);
    let memberId: string | undefined;
    try {
      await offered.promise;
      expect(runtime.offers.get(bot.id)).toBe(true);
      const { organizationId } = await db.space.findUniqueOrThrow({ where: { id: owner.spaceId } });
      const member = await db.member.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId: outsider.userId,
          role: "guest",
          createdAt: new Date(),
        },
      });
      memberId = member.id;
      resume.resolve();
      const blocks = await pending;
      expect(blocks.filter(({ kind }) => kind === "coach_summary")).toHaveLength(previousCount);
    } finally {
      runtime.beforeSummary = undefined;
      resume.resolve();
      if (memberId) await db.member.delete({ where: { id: memberId } });
      await pending;
    }
  });

  describe("built-in check-ins", () => {
    let cookie: string;
    let me: { userId: string; spaceId: string };
    let coach: Bot;
    let weekly: Routine;
    let food: Routine;
    let minute = 0;
    // A zone where it is around midday now, so the meal window and quiet hours below hold all day.
    const offset = 12 - new Date().getUTCHours();
    const zone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
    const db = () => asSystem(handles.prisma);
    const today = () => wallClock(new Date(), zone).slice(0, 10);
    const ask = <P extends RpcPath>(path: P, input?: RpcInput<P>) => rpc(path, input, cookie);

    async function settings(choices: Partial<CoachReminderChoices>) {
      const { skipFoodOn: _skip, ...base } = defaultCoachReminders();
      await ask("coach/saveReminders", {
        botId: coach.id,
        settings: { ...base, foodWindowStart: "10:00", ...choices },
      });
    }

    /** One due occurrence through the routine worker's own handler, a minute before the last. */
    async function fire(...routines: Routine[]) {
      minute += 1;
      const at = new Date(Math.floor(Date.now() / 60_000) * 60_000 - minute * 60_000);
      for (const routine of routines)
        await db().routine.update({
          where: { id: routine.id },
          data: { active: true, nextRunAt: at, timezone: zone },
        });
      const before = runtime.requests.length;
      await Promise.all(routines.map((routine) => wake(routine.id, at)));
      expect(runtime.requests.length).toBe(before);
      return Promise.all(
        routines.map(async (routine) => {
          const run = await db().run.findFirstOrThrow({
            where: { routineId: routine.id },
            orderBy: { createdAt: "desc" },
          });
          const thread = await ask("threads/get", { botId: coach.id });
          return {
            at,
            run,
            messages: thread.messages.filter((message) => message.runId === run.id),
          };
        }),
      );
    }

    /** What the worker runs for a routine's wakeup job, in the system context it runs in. */
    function wake(routineId: string, at: Date) {
      return runAsSystem("test routine wakeup", () =>
        handles.executor.wakeRoutine(routineId, at.toISOString()),
      );
    }

    async function meal(time: string | undefined) {
      const id = randomUUID();
      const entry: CoachPayload = {
        kind: "meal",
        name: "Window test",
        source: "manual",
        ...(time ? { time } : {}),
        items: [{ name: "Rice", portion: "", kcal: 200, protein: null, carbs: null, fat: null }],
      };
      const saved = await ask("coach/save", {
        botId: coach.id,
        date: today(),
        entry,
        id,
        expectedRevision: 0,
      });
      return () => ask("coach/remove", { botId: coach.id, id, expectedRevision: saved.revision });
    }

    beforeAll(async () => {
      cookie = await signup();
      me = await rpc("me", undefined, cookie);
      const templates: BotTemplateListing[] = await ask("bots/templates");
      const template = templates.find((item) => item.id === COACH_TEMPLATE_ID)!;
      ({ bot: coach } = await ask("bots/createFromTemplate", {
        templateId: COACH_TEMPLATE_ID,
        version: template.version,
      }));
      const checks = (await ask("routines/list", { botId: coach.id })).filter(
        (routine) => routine.builtIn,
      );
      weekly = checks.find((routine) => routine.name === "Weekly review")!;
      food = checks.find((routine) => routine.name === "Food check-in")!;
      await settings({});
    });

    it("installs the weekly review and food check-in as two paused routines", async () => {
      const checks = (await ask("routines/list", { botId: coach.id })).filter(
        (routine) => routine.builtIn,
      );
      expect(checks).toHaveLength(2);
      expect(weekly).toMatchObject({ active: false, builtIn: true });
      expect(food).toMatchObject({ active: false, builtIn: true });
      const rows = await db().routine.findMany({
        where: { id: { in: [weekly.id, food.id] } },
        select: { handler: true, nextRunAt: true },
      });
      expect(rows.map(({ handler }) => handler).sort()).toEqual(["coach.food", "coach.weekly"]);
      expect(rows.every(({ nextRunAt }) => nextRunAt === null)).toBe(true);
    });

    it("schedules one private shopping check and only posts for items left to buy", async () => {
      const botId = coach.id;
      const schedule = { botId, active: true, weekday: 3, time: "11:15" };
      await ask("coach/nutrition/saveShoppingReminder", schedule);
      await ask("coach/nutrition/saveShoppingReminder", { ...schedule, time: "12:30" });
      expect(await ask("coach/nutrition/shoppingReminder", { botId })).toMatchObject({
        weekday: 3,
        time: "12:30",
        active: true,
      });
      const checks = (await ask("routines/list", { botId })).filter(
        (row) => row.name === "Shopping reminder",
      );
      expect(checks).toHaveLength(1);
      const routine = checks[0]!;
      const id = randomUUID();
      const entry = {
        kind: "shopping_item",
        name: "Lentils",
        quantity: 1,
        unit: "kg",
        purchased: false,
      } as const;
      const saved = await ask("coach/save", {
        botId,
        id,
        expectedRevision: 0,
        date: today(),
        entry,
      });
      try {
        const [sent] = await fire(routine);
        expect(sent!.messages).toHaveLength(1);
        expect(shownMessageBlocks(sent!.messages[0]!.blocks)).toEqual([
          { kind: "coach_check_in", check: "shopping", date: today() },
        ]);
        await ask("coach/save", {
          botId,
          id,
          date: today(),
          expectedRevision: saved.revision,
          entry: { ...entry, purchased: true },
        });
        expect((await fire(routine))[0]!.messages).toHaveLength(0);
      } finally {
        await ask("coach/nutrition/saveShoppingReminder", { ...schedule, active: false });
      }
      expect(await db().routine.findUnique({ where: { id: routine.id } })).toMatchObject({
        active: false,
        nextRunAt: null,
      });
    });

    it("keeps a built-in's own check when an edit sends other fields, and never runs it on demand", async () => {
      const prompt = (await db().routine.findUniqueOrThrow({ where: { id: food.id } })).prompt;
      await ask("routines/update", { routineId: food.id, prompt: "Something else", active: false });
      expect((await db().routine.findUniqueOrThrow({ where: { id: food.id } })).prompt).toBe(
        prompt,
      );
      expect((await raw("routines/testRun", { routineId: food.id }, cookie)).status).toBe(400);
    });

    it("posts both checks once when they fall in the same minute, without a model, with history", async () => {
      const removeMeal = await meal("08:00");
      try {
        const [review, check] = await fire(weekly, food);
        for (const { run, messages } of [review!, check!]) {
          expect(run).toMatchObject({ status: "completed", trigger: "routine" });
          expect(messages).toHaveLength(1);
        }
        expect(review!.messages[0]!.blocks).toEqual([
          { kind: "text", text: "Your weekly review is ready.", fallback: true },
          { kind: "coach_check_in", check: "weekly", date: today() },
        ]);
        expect(shownMessageBlocks(check!.messages[0]!.blocks)).toEqual([
          { kind: "coach_check_in", check: "food", date: today() },
        ]);
        const history = await ask("routines/history", { routineId: food.id });
        expect(history.runs[0]).toMatchObject({ id: check!.run.id });
        // A repeated delivery of the same occurrence finds its run and posts nothing more.
        await db().routine.update({ where: { id: food.id }, data: { nextRunAt: check!.at } });
        await wake(food.id, check!.at);
        expect(await db().run.count({ where: { routineId: food.id } })).toBe(history.runs.length);
        // The next occurrence was queued with the claim.
        expect(
          (await db().routine.findUniqueOrThrow({ where: { id: food.id } })).nextRunAt!.getTime(),
        ).toBeGreaterThan(check!.at.getTime());
      } finally {
        await removeMeal();
      }
    });

    it("judges the meal window by when a meal was eaten, not when it was logged", async () => {
      const breakfast = await meal("08:00");
      const lunch = await meal("10:30");
      try {
        const [covered] = await fire(food);
        expect(covered!.messages).toHaveLength(0);
        await lunch();
        const [due] = await fire(food);
        expect(due!.messages).toHaveLength(1);
        const untimed = await meal(undefined);
        try {
          const [unknown] = await fire(food);
          expect(unknown!.messages).toHaveLength(0);
        } finally {
          await untimed();
        }
      } finally {
        await breakfast();
      }
    });

    it("stays quiet in quiet hours that cross midnight and posts outside them", async () => {
      const removeMeal = await meal("08:00");
      try {
        await settings({ quietHours: { start: "11:00", end: "10:00" } });
        const quiet = await fire(weekly, food);
        expect(quiet.flatMap(({ messages }) => messages)).toHaveLength(0);
        await settings({ quietHours: { start: "22:00", end: "10:00" } });
        const [posted] = await fire(food);
        expect(posted!.messages).toHaveLength(1);
      } finally {
        await settings({});
        await removeMeal();
      }
    });

    it("skips the food check-in for the rest of the local day only", async () => {
      const [first] = await fire(food);
      const card = first!.messages[0]!;
      await ask("coach/skipCheckIn", { botId: coach.id, messageId: card.id });
      const thread = await ask("threads/get", { botId: coach.id });
      expect(thread.messages.find(({ id }) => id === card.id)?.blocks).toContainEqual(
        expect.objectContaining({ kind: "coach_check_in", skipped: true }),
      );
      const [skipped] = await fire(food);
      expect(skipped!.messages).toHaveLength(0);
      const stored = await db().coachReminder.findUniqueOrThrow({ where: { botId: coach.id } });
      const yesterday = new Date(Date.parse(`${today()}T00:00:00Z`) - 86_400_000)
        .toISOString()
        .slice(0, 10);
      await db().coachReminder.update({
        where: { botId: coach.id },
        data: { settings: { ...(stored.settings as object), skipFoodOn: yesterday } },
      });
      const [nextDay] = await fire(food);
      expect(nextDay!.messages).toHaveLength(1);
    });

    it("stays quiet when a meal that day cannot be read", async () => {
      const row = await db().coachRecord.create({
        data: {
          spaceId: me.spaceId,
          userId: me.userId,
          recordId: randomUUID(),
          date: today(),
          kind: "meal",
          content: { kind: "meal", unreadable: true },
        },
      });
      try {
        const [check] = await fire(food);
        expect(check!.messages).toHaveLength(0);
      } finally {
        await db().coachRecord.delete({ where: { id: row.id } });
      }
    });

    it("leaves a paused check off, whatever wakeup arrives", async () => {
      await ask("routines/update", { routineId: food.id, active: false });
      const paused = await db().routine.findUniqueOrThrow({ where: { id: food.id } });
      expect(paused).toMatchObject({ active: false, nextRunAt: null });
      const runs = await db().run.count({ where: { routineId: food.id } });
      await wake(food.id, new Date());
      expect(await db().run.count({ where: { routineId: food.id } })).toBe(runs);
    });

    it("hides the checks and their history from a new member and stops delivery", async () => {
      await fire(weekly);
      const { organizationId } = await db().space.findUniqueOrThrow({
        where: { id: me.spaceId },
        select: { organizationId: true },
      });
      const memberCookie = await signup();
      const member = await rpc("me", undefined, memberCookie);
      const stamp = randomUUID();
      await db().member.create({
        data: {
          id: `coach-member-${stamp}`,
          organizationId,
          userId: member.userId,
          role: "member",
          createdAt: new Date(),
        },
      });
      if (
        !(await db().spaceMember.count({ where: { spaceId: me.spaceId, userId: member.userId } }))
      )
        await db().spaceMember.create({
          data: {
            id: `coach-space-member-${stamp}`,
            spaceId: me.spaceId,
            organizationId,
            userId: member.userId,
            role: "member",
            createdAt: new Date(),
          },
        });
      const asMember = (path: RpcPath, input: unknown) =>
        raw(path, input, memberCookie, me.spaceId);
      expect((await asMember("coach/today", { botId: coach.id, date })).status).toBe(404);
      expect((await asMember("threads/get", { botId: coach.id })).status).toBe(404);
      const rosters = createRepos(db());
      const previews = async (userId: string) =>
        (await rosters.listSpaceBotsForSpaces([me.spaceId], userId)).map((row) => row.id);
      expect(await previews(me.userId)).toContain(coach.id);
      expect(await previews(member.userId)).not.toContain(coach.id);
      if (process.env.DATABASE_MIGRATION_URL !== process.env.DATABASE_URL) {
        const thread = await db().thread.findUniqueOrThrow({ where: { botId: coach.id } });
        const countMessages = (userId: string) =>
          runAsTenant({ spaceId: me.spaceId, userId }, () =>
            handles.prisma.message.count({ where: { threadId: thread.id } }),
          );
        expect(await countMessages(me.userId)).toBeGreaterThan(0);
        expect(await countMessages(member.userId)).toBe(0);
      }
      const listed = await asMember("routines/listForMentions", { botIds: [coach.id] });
      expect(JSON.stringify(await listed.json())).not.toContain(weekly.id);
      for (const [path, input] of [
        ["routines/history", { routineId: weekly.id }],
        ["routines/update", { routineId: weekly.id, active: true }],
        ["routines/remove", { routineId: weekly.id }],
        ["routines/testRun", { routineId: weekly.id }],
      ] as const) {
        expect((await asMember(path, input)).status, path).toBe(404);
      }
      expect((await db().routine.findUniqueOrThrow({ where: { id: weekly.id } })).active).toBe(
        true,
      );
      const [silent] = await fire(weekly);
      expect(silent!.run.status).toBe("completed");
      expect(await db().message.count({ where: { runId: silent!.run.id } })).toBe(0);
      await db().member.update({
        where: { id: `coach-member-${stamp}` },
        data: { role: "admin" },
      });
      expect((await asMember("threads/get", { botId: coach.id })).status).toBe(404);
      expect((await asMember("coach/today", { botId: coach.id, date })).status).toBe(404);
    });
  });

  it("posts one follow-up for a new confirmed log dated today, never for an import or another day", async () => {
    const base = defaultCoachReminders();
    const { skipFoodOn: _skip, ...choices } = base;
    await rpc("coach/saveReminders", { botId: bot.id, settings: { ...choices, followUp: true } });
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const item = { name: "Apple", portion: "1", kcal: 90, protein: null, carbs: null, fat: null };
    const meal = (source: "manual" | "imported"): Extract<CoachPayload, { kind: "meal" }> => ({
      kind: "meal",
      name: "Follow-up test",
      source,
      items: [item],
    });
    const saves = [
      { id: randomUUID(), date: today, entry: meal("manual") },
      { id: randomUUID(), date: today, entry: meal("imported") },
      { id: randomUUID(), date: yesterday, entry: meal("manual") },
    ];
    const db = asSystem(handles.prisma);
    try {
      for (const input of saves) {
        await rpc("coach/save", { botId: bot.id, ...input, expectedRevision: 0 });
      }
      // A retried save and a later edit add nothing.
      await rpc("coach/save", { botId: bot.id, ...saves[0]!, expectedRevision: 0 });
      await rpc("coach/save", {
        botId: bot.id,
        ...saves[0]!,
        entry: { ...meal("manual"), name: "Edited" },
        expectedRevision: 1,
      });
      const counts = await Promise.all(
        saves.map(async ({ id }) => {
          const row = await db.coachRecord.findFirstOrThrow({
            where: { spaceId: owner.spaceId, userId: owner.userId, recordId: id },
            select: { id: true },
          });
          return db.message.count({
            where: { botId: bot.id, clientNonce: `coach-follow-up:${row.id}` },
          });
        }),
      );
      expect(counts).toEqual([1, 0, 0]);
    } finally {
      for (const { id } of saves) {
        const row = await db.coachRecord.findFirst({
          where: { spaceId: owner.spaceId, userId: owner.userId, recordId: id },
          select: { revision: true },
        });
        if (row) await rpc("coach/remove", { botId: bot.id, id, expectedRevision: row.revision });
      }
      await rpc("coach/saveReminders", { botId: bot.id, settings: choices });
    }
  });

  it("opens the same private template instance and refuses a different account", async () => {
    const repeated = await rpc("bots/createFromTemplate", {
      templateId: COACH_TEMPLATE_ID,
      version: 1,
    });
    expect(repeated).toMatchObject({ created: false, bot: { id: bot.id } });
    expect(await rpc("coach/status", { botId: bot.id })).toEqual({ available: true });
    expect(await rpc("coach/status", { botId: bot.id }, outsideCookie)).toEqual({
      available: false,
    });
    expect(
      (await raw("coach/entries", { botId: bot.id, kind: "meal" }, outsideCookie)).status,
    ).toBe(404);

    const db = asSystem(handles.prisma);
    const { organizationId } = await db.space.findUniqueOrThrow({ where: { id: owner.spaceId } });
    const member = await db.member.create({
      data: {
        id: randomUUID(),
        organizationId,
        userId: outsider.userId,
        role: "guest",
        createdAt: new Date(),
      },
    });
    try {
      expect((await rpc("bots/templates")).some((item) => item.id === COACH_TEMPLATE_ID)).toBe(
        false,
      );
      expect((await raw("coach/today", { botId: bot.id, date })).status).toBe(404);
      expect(
        (await raw("bots/createFromTemplate", { templateId: COACH_TEMPLATE_ID, version: 1 }))
          .status,
      ).toBe(403);
    } finally {
      await db.member.delete({ where: { id: member.id } });
    }
  });

  it("returns the real catalog and saves a reviewed plan and resumed workout", async () => {
    const catalog = await rpc("coach/catalog", {
      botId: bot.id,
      query: "dumbbell biceps",
      offset: 0,
    });
    const item = catalog.exercises[0]!;
    expect(item).toMatchObject({ equipment: "dumbbell", target: "biceps" });
    expect(item.instructions[0]?.length).toBeGreaterThan(20);
    const custom = await save({
      kind: "exercise",
      category: "strength",
      name: "Test custom movement",
      equipment: "",
      instructions: "",
    });
    const day = {
      name: "Strength",
      minutes: 40,
      exercises: [
        { exerciseId: item.id, exerciseName: item.name, reps: 10, sets: 2, restSeconds: 60 },
        {
          exerciseId: custom.id,
          exerciseName: "Test custom movement",
          reps: 5,
          sets: 1,
          restSeconds: 60,
        },
      ],
    };
    await save(
      {
        kind: "plan",
        name: "Test training plan",
        goal: "",
        equipment: "",
        days: [day],
        active: true,
      },
      COACH_ACTIVE_PLAN_ID,
    );
    expect((await rpc("coach/activePlan", { botId: bot.id }))?.entry).toMatchObject({
      days: [day],
    });
    const workout = startCoachWorkout(day);
    const session = await save(workout);
    const sets = workout.sets.map((set, index) =>
      index === 0 ? { ...set, done: true, reps: 8, kg: 20 } : set,
    );
    const progress = await save({ ...workout, sets }, session.id, session.revision);
    expect((await rpc("coach/entries", { botId: bot.id, kind: "workout" })).entries).toEqual([
      progress,
    ]);
    const completed = await save(
      { ...workout, status: "complete", sets },
      progress.id,
      progress.revision,
    );
    expect(completed.entry.kind === "workout" && coachWorkoutVolume(completed.entry)).toBe(160);
    expect((await rpc("coach/today", { botId: bot.id, date })).completedWorkouts).toBe(1);
  });

  it("encrypts meal content, checks revisions, and rolls corrected totals into Today", async () => {
    const meal: CoachPayload = {
      kind: "meal",
      name: "Test meal",
      source: "manual",
      items: [
        { name: "Test food", portion: "", kcal: 250, protein: null, carbs: null, fat: null },
        { name: "Unknown portion", portion: "", kcal: null, protein: null, carbs: null, fat: null },
      ],
    };
    const submission = randomUUID();
    const records = await Promise.all([save(meal, submission), save(meal, submission)]);
    expect(records[0]).toEqual(records[1]);
    const row = await asSystem(handles.prisma).coachRecord.findFirstOrThrow({
      where: { recordId: submission },
    });
    const db = createDb(process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL!);
    try {
      const [stored] = await asSystem(db.prisma).$queryRaw<
        { content: unknown }[]
      >`SELECT content FROM coach_records WHERE id = ${row.id}`;
      expect(JSON.stringify(stored?.content)).not.toContain(meal.name);
      const crossOwner = await runAsTenant({ ...outsider, spaceId: owner.spaceId }, () =>
        handles.prisma.coachRecord.findMany({ where: { recordId: submission } }),
      );
      if (process.env.DATABASE_MIGRATION_URL !== process.env.DATABASE_URL)
        expect(crossOwner).toEqual([]);
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
    expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
      kcal: 250,
      knownItems: 1,
      unknownItems: 1,
      meals: 1,
    });
    const corrected = { ...meal, items: [{ ...meal.items[0]!, kcal: 275 }] };
    expect(await save(corrected, submission, 1)).toMatchObject({ revision: 2 });
    expect(
      (
        await raw("coach/save", {
          botId: bot.id,
          id: submission,
          date,
          expectedRevision: 1,
          entry: meal,
        })
      ).status,
    ).toBe(409);
    expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
      kcal: 275,
      unknownItems: 0,
    });
    await rpc("coach/remove", { botId: bot.id, id: submission, expectedRevision: 2 });
    expect((await rpc("coach/today", { botId: bot.id, date })).kcal).toBe(0);
  });

  it("records running intervals and check-ins and replaces per-source device totals", async () => {
    await save({
      kind: "cardio",
      name: "Test run",
      minutes: 24,
      kilometers: 3,
      intervals: [{ workSeconds: 120, restSeconds: 60 }],
      notes: "",
    });
    await save({ kind: "check_in", weightKg: null, notes: "Test check-in" });
    expect((await rpc("coach/entries", { botId: bot.id, kind: "check_in" })).entries).toHaveLength(
      1,
    );
    await save({ kind: "steps", source: "ios", steps: 1500 });
    await save({ kind: "steps", source: "ios", steps: 2000 });
    await save({ kind: "steps", source: "android", steps: 2200 });
    expect((await rpc("coach/entries", { botId: bot.id, kind: "steps" })).entries).toHaveLength(2);
    expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
      cardioMinutes: 24,
      steps: 2200,
      stepSource: "android",
    });
  });

  it("keeps saved food lookup scoped to Coach even when the owner names another bot Coach", async () => {
    const ordinary = await rpc("bots/create", {
      name: "Coach",
      instructions: "Answer the user.",
    });
    const response = await raw("coach/foods", { botId: ordinary.id, query: "036000291452" });
    expect(response.status).toBe(404);
  });

  it("finds a saved food by a barcode typed with spaces or at another printed length", async () => {
    const food = await save({
      kind: "food",
      name: "Test cereal",
      portion: "1 bowl",
      barcode: "036000291452",
      kcal: 150,
      protein: 4,
      carbs: 30,
      fat: 2,
    });
    const foods = async (query: string) =>
      (await rpc("coach/foods", { botId: bot.id, query })).foods.map(({ id }) => id);
    try {
      expect(await foods("0 36000-29145 2")).toEqual([food.id]);
      expect(await foods("0036000291452")).toEqual([food.id]);
    } finally {
      await rpc("coach/remove", { botId: bot.id, id: food.id, expectedRevision: food.revision });
    }
  });

  it("finds the owner's saved foods by name or exact barcode and counts one only once eaten", async () => {
    const food = await save({
      kind: "food",
      name: "Test oat bar",
      portion: "1 bar",
      barcode: "40000000000017",
      kcal: 180,
      protein: 5,
      carbs: null,
      fat: 7,
    });
    const foods = async (query: string) =>
      (await rpc("coach/foods", { botId: bot.id, query })).foods.map(({ id }) => id);
    let meal: Awaited<ReturnType<typeof save>> | undefined;
    try {
      expect(await foods("OAT")).toEqual([food.id]);
      expect(await foods("40000000000017")).toEqual([food.id]);
      expect(await foods("40000000")).toEqual([]);
      expect(
        (await raw("coach/foods", { botId: bot.id, query: "oat" }, outsideCookie)).status,
      ).toBe(404);
      expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
        meals: 0,
        kcal: 0,
      });
      if (food.entry.kind !== "food") throw new Error("Expected a food");
      meal = await save({
        kind: "meal",
        name: "Snack",
        source: "manual",
        items: addCoachFood([emptyCoachMealItem()], food.id, food.entry),
      });
      expect(meal.entry).toMatchObject({ items: [{ foodId: food.id, kcal: 180 }] });
      expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
        meals: 1,
        kcal: 180,
      });
    } finally {
      for (const record of [meal, food])
        if (record)
          await rpc("coach/remove", {
            botId: bot.id,
            id: record.id,
            expectedRevision: record.revision,
          });
    }
  });

  it("adds a recipe's chosen ingredients to the list once, apart from pantry stock", async () => {
    const item = (name: string, portion: string) => ({
      name,
      portion,
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
    });
    const recipe = await save({
      kind: "recipe",
      name: "Test lentil stew",
      servings: 2,
      instructions: "",
      items: [
        item("Test red lentils", "200 g"),
        item("Test shallot", "1"),
        item("Test cumin", "a pinch"),
      ],
    });
    const pantry = await save({
      kind: "pantry_item",
      name: "test shallot",
      quantity: 3,
      unit: "",
      expiresOn: null,
    });
    const input = { botId: bot.id, recipeId: recipe.id };
    const partial = await save({
      kind: "pantry_item",
      name: "Test red lentils",
      quantity: 50,
      unit: "g",
      expiresOn: null,
    });
    const expired = await save({
      kind: "pantry_item",
      name: "Test red lentils",
      quantity: 500,
      unit: "g",
      expiresOn: "2001-01-01",
    });
    const ours = new Set(["Test red lentils", "Test shallot", "Test cumin"]);
    const listed = async () =>
      (await rpc("coach/entries", { botId: bot.id, kind: "shopping_item" })).entries.filter(
        ({ entry }) => entry.kind === "shopping_item" && ours.has(entry.name),
      );
    try {
      expect((await rpc("coach/recipeShopping", input)).items).toEqual([
        { name: "Test red lentils", quantity: 150, unit: "g", have: null },
        { name: "Test shallot", quantity: 1, unit: "", have: "pantry" },
        { name: "Test cumin", quantity: 1, unit: "", have: null },
      ]);
      expect((await raw("coach/recipeShopping", input, outsideCookie)).status).toBe(404);
      const names = ["Test red lentils", "Test shallot"];
      expect(await rpc("coach/addRecipeShopping", { ...input, names })).toEqual({ added: 2 });
      expect(await rpc("coach/addRecipeShopping", { ...input, names })).toEqual({ added: 0 });
      expect((await listed()).map(({ entry }) => entry)).toEqual(
        expect.arrayContaining([
          {
            kind: "shopping_item",
            name: "Test red lentils",
            quantity: 150,
            unit: "g",
            purchased: false,
          },
          { kind: "shopping_item", name: "Test shallot", quantity: 1, unit: "", purchased: false },
        ]),
      );
      expect(await listed()).toHaveLength(2);
      expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
        meals: 0,
        kcal: 0,
      });
    } finally {
      for (const record of [...(await listed()), recipe, pantry, expired, partial])
        await rpc("coach/remove", {
          botId: bot.id,
          id: record.id,
          expectedRevision: record.revision,
        });
    }
  });

  it("reads exercise records from the owner's completed workouts only", async () => {
    const set = (kg: number, done: boolean) => ({
      exerciseId: "test-records-row",
      exerciseName: "Test cable row",
      reps: 8,
      kg,
      done,
      plannedReps: 8,
    });
    const complete = await save({
      kind: "workout",
      name: "Test pull day",
      status: "complete",
      sets: [
        { ...set(90, true), warmup: true },
        set(40, true),
        { ...set(40, true), repsInReserve: 2 },
      ],
    });
    const run = await save({
      kind: "cardio",
      name: "Test effort run",
      minutes: 30,
      kilometers: 5,
      intervals: [],
      effort: 7,
      notes: "",
    });
    expect(run.entry).toMatchObject({ effort: 7 });
    const open = await save({
      kind: "workout",
      name: "Test unfinished",
      status: "in_progress",
      sets: [set(90, false)],
    });
    try {
      const { exercises } = await rpc("coach/exerciseRecords", { botId: bot.id });
      expect(exercises.find(({ exerciseId }) => exerciseId === "test-records-row")).toEqual({
        exerciseId: "test-records-row",
        exerciseName: "Test cable row",
        best: { kg: 40, reps: 8, date, workoutId: complete.id },
        last: { date, workoutId: complete.id },
        nextKg: 42.5,
      });
      expect((await raw("coach/exerciseRecords", { botId: bot.id }, outsideCookie)).status).toBe(
        404,
      );
    } finally {
      for (const record of [complete, open, run])
        await rpc("coach/remove", {
          botId: bot.id,
          id: record.id,
          expectedRevision: record.revision,
        });
    }
  });

  it("totals water by day, keeps the night's sleep and accepts a measurement without a weight", async () => {
    const day = "2026-10-20";
    const entry = (record: CoachPayload) =>
      rpc("coach/save", {
        botId: bot.id,
        id: randomUUID(),
        date: day,
        expectedRevision: 0,
        entry: record,
      });
    const saved = [
      await entry({ kind: "water", ml: 300 }),
      await entry({ kind: "water", ml: 450 }),
      await entry({ kind: "sleep", minutes: 435, quality: 4, notes: "" }),
      await entry({ kind: "check_in", weightKg: null, waistCm: 82.5, notes: "" }),
      await entry({
        kind: "nutrition_target",
        kcal: null,
        protein: null,
        carbs: null,
        fat: null,
        waterMl: 2000,
      }),
    ];
    try {
      expect(await rpc("coach/today", { botId: bot.id, date: day })).toMatchObject({
        waterMl: 750,
        sleepMinutes: 435,
        weightKg: null,
        kcal: 0,
        target: { waterMl: 2000, kcal: null },
      });
      const report = async (metric: "waistCm" | "sleepHours" | "waterMl" | "weightKg") => {
        const { pageId } = await rpc("coach/saveReport", {
          botId: bot.id,
          title: "Trend",
          metric,
          from: day,
          through: day,
          labels: {
            metric: "Trend",
            unit: "",
            total: "Total",
            average: "Average",
            entries: "Entries",
            date: "Date",
            entry: "Entry",
            empty: "Nothing recorded",
            partial: "Partial",
          },
        });
        const page = await rpc("pages/get", { pageId });
        await rpc("pages/remove", { pageId });
        const data = ((page.sources ?? {})[COACH_REPORT_SOURCE_ID] as { value: CoachReportData })
          .value;
        return { value: data.days[0]?.value, total: data.total, entries: data.entries.length };
      };
      expect(await report("waistCm")).toEqual({ value: 82.5, total: null, entries: 1 });
      expect(await report("sleepHours")).toEqual({ value: 7.3, total: null, entries: 1 });
      expect(await report("waterMl")).toEqual({ value: 750, total: 750, entries: 2 });
      expect(await report("weightKg")).toEqual({ value: null, total: null, entries: 0 });
      const empty = { kind: "check_in", weightKg: null, waistCm: null, notes: "" };
      expect(
        (
          await raw("coach/save", {
            botId: bot.id,
            id: randomUUID(),
            date: day,
            expectedRevision: 0,
            entry: empty,
          })
        ).status,
      ).toBe(400);
    } finally {
      for (const record of saved)
        await rpc("coach/remove", {
          botId: bot.id,
          id: record.id,
          expectedRevision: record.revision,
        });
    }
  });

  it("suggests the owner's recipes that use pantry stock, leaving out expired stock", async () => {
    const day = "2026-10-21";
    const entry = (record: CoachPayload) =>
      rpc("coach/save", {
        botId: bot.id,
        id: randomUUID(),
        date: day,
        expectedRevision: 0,
        entry: record,
      });
    const item = (name: string) => ({
      name,
      portion: "",
      kcal: null,
      protein: null,
      carbs: null,
      fat: null,
    });
    const saved = [
      await entry({
        kind: "recipe",
        name: "Test pantry hash",
        servings: 2,
        instructions: "",
        items: [item("Test pantry potato"), item("Test pantry egg")],
      }),
      await entry({
        kind: "pantry_item",
        name: "Test pantry potato",
        quantity: 2,
        unit: "",
        expiresOn: "2026-10-22",
      }),
      await entry({
        kind: "pantry_item",
        name: "Test pantry egg",
        quantity: 6,
        unit: "",
        expiresOn: "2026-10-20",
      }),
    ];
    try {
      const { recipes } = await rpc("coach/pantryRecipes", { botId: bot.id, date: day });
      expect(
        recipes
          .filter(({ recipe }) => recipe.id === saved[0]!.id)
          .map(({ inPantry, ingredients, expiringSoon }) => ({
            inPantry,
            ingredients,
            expiringSoon,
          })),
      ).toEqual([{ inPantry: 1, ingredients: 2, expiringSoon: true }]);
      expect(
        (await raw("coach/pantryRecipes", { botId: bot.id, date: day }, outsideCookie)).status,
      ).toBe(404);
    } finally {
      for (const record of saved)
        await rpc("coach/remove", {
          botId: bot.id,
          id: record.id,
          expectedRevision: record.revision,
        });
    }
  });

  it("applies each daily target from its start date onward without counting it as food", async () => {
    const target = (on: string, kcal: number) =>
      rpc("coach/save", {
        botId: bot.id,
        id: randomUUID(),
        date: on,
        expectedRevision: 0,
        entry: { kind: "nutrition_target", kcal, protein: 120, carbs: null, fat: null },
      });
    const first = await target("2026-11-03", 2000);
    const second = await target("2026-11-05", 1800);
    try {
      const { days } = await rpc("coach/progress", { botId: bot.id, through: "2026-11-06" });
      expect(days.map((day) => [day.date, day.target?.kcal ?? null, day.kcal])).toEqual([
        ["2026-11-06", 1800, 0],
        ["2026-11-05", 1800, 0],
        ["2026-11-04", 2000, 0],
        ["2026-11-03", 2000, 0],
        ["2026-11-02", null, 0],
        ["2026-11-01", null, 0],
        ["2026-10-31", null, 0],
      ]);
      expect(days[0]?.target).toEqual({
        kcal: 1800,
        protein: 120,
        carbs: null,
        fat: null,
        waterMl: null,
      });
    } finally {
      for (const saved of [first, second])
        await rpc("coach/remove", {
          botId: bot.id,
          id: saved.id,
          expectedRevision: saved.revision,
        });
    }
  });

  it("adds known macros from meals without replacing unknown amounts with zero", async () => {
    const mealDate = "2026-12-08";
    const saved = await rpc("coach/save", {
      botId: bot.id,
      id: randomUUID(),
      date: mealDate,
      expectedRevision: 0,
      entry: {
        kind: "meal",
        name: "Test estimate",
        source: "photo_estimate",
        items: [
          { name: "Test food A", portion: "", kcal: null, protein: 12, carbs: 0, fat: null },
          { name: "Test food B", portion: "", kcal: null, protein: 3, carbs: null, fat: null },
        ],
      },
    });
    try {
      expect((await rpc("coach/today", { botId: bot.id, date: mealDate })).macros).toEqual({
        protein: 15,
        carbs: 0,
        fat: null,
        partial: true,
        includesEstimates: true,
      });
    } finally {
      await rpc("coach/remove", { botId: bot.id, id: saved.id, expectedRevision: saved.revision });
    }
  });

  it("leaves recipes unsaved when a scan or recipe request fails", async () => {
    const before = await rpc("coach/entries", { botId: bot.id, kind: "recipe" });
    expect((await raw("coach/scanIngredients", { botId: bot.id, photo: "aGVsbG8=" })).status).toBe(
      400,
    );
    const unavailable = await raw("coach/generateRecipe", {
      botId: bot.id,
      ingredients: "Lentils",
      cuisine: "Ethiopian",
      meal: "dinner",
      servings: 2,
      diet: "vegan",
      highProtein: true,
      notes: "",
    });
    expect(unavailable.status).toBe(400);
    expect(await rpc("coach/entries", { botId: bot.id, kind: "recipe" })).toEqual(before);
  });

  it("leaves nutrition untouched when an estimate cannot use a real model", async () => {
    expect(
      (await raw("coach/mealEstimate", { botId: bot.id, description: "", photo: "aGVsbG8=" }))
        .status,
    ).toBe(400);
    const unavailable = await raw("coach/mealEstimate", {
      botId: bot.id,
      description: "Food description",
    });
    expect(unavailable.status).toBe(400);
    expect((await rpc("coach/entries", { botId: bot.id, kind: "meal" })).entries).toEqual([]);
  });

  it("labels a total when it includes known calories from an estimate", async () => {
    const meal: CoachPayload = {
      kind: "meal",
      name: "Test estimate",
      source: "photo_estimate",
      items: [
        { name: "Test food", portion: "", kcal: null, protein: null, carbs: null, fat: null },
      ],
    };
    const saved = await save(meal);
    try {
      expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({
        kcal: 0,
        includesEstimates: false,
      });
      await save({ ...meal, items: [{ ...meal.items[0]!, kcal: 480 }] }, saved.id, saved.revision);
      expect((await rpc("coach/progress", { botId: bot.id, through: date })).days[0]).toMatchObject(
        {
          kcal: 480,
          includesEstimates: true,
        },
      );
    } finally {
      const record = (await rpc("coach/entries", { botId: bot.id, kind: "meal" })).entries.find(
        ({ id }) => id === saved.id,
      );
      if (record)
        await rpc("coach/remove", {
          botId: bot.id,
          id: record.id,
          expectedRevision: record.revision,
        });
    }
  });

  it("shows committed totals for the selected week", async () => {
    const progress = await rpc("coach/progress", { botId: bot.id, through: date });
    expect(progress.days).toHaveLength(7);
    expect(progress.days[0]).toMatchObject({ date, cardioMinutes: 24, steps: 2200 });
    expect(progress.days.at(-1)).toMatchObject({
      date: "2026-12-03",
      meals: 0,
      steps: null,
      weightKg: null,
    });
    expect(
      (await raw("coach/progress", { botId: bot.id, through: date }, outsideCookie)).status,
    ).toBe(404);
  });

  it("includes the previous four weeks when that progress range is selected", async () => {
    const progress = await rpc("coach/progress", { botId: bot.id, through: date, days: 28 });
    expect(progress.days).toHaveLength(28);
    expect(progress.days.at(-1)?.date).toBe("2026-11-12");
  });

  it("keeps a recorded route private and intact when an older client edits its notes", async () => {
    const route = {
      points: [
        { latitude: 1, longitude: 179.999, timestamp: 1_000, startsSegment: true },
        { latitude: 1, longitude: -179.999, timestamp: 11_000, startsSegment: false },
        { latitude: 2, longitude: -178, timestamp: 120_000, startsSegment: true },
      ],
    };
    const entry = {
      kind: "cardio",
      name: "Recorded run",
      minutes: 2,
      kilometers: null,
      intervals: [],
      notes: "",
    } as const;
    const id = randomUUID();
    const saved = await save({ ...entry, intervals: [], route }, id);
    expect(saved.entry).toMatchObject({ route, kilometers: 0.22 });
    const updated = await save(
      { ...entry, intervals: [], notes: "Updated notes" },
      id,
      saved.revision,
    );
    expect(updated.entry).toMatchObject({ route, kilometers: 0.22, notes: "Updated notes" });
    const outside = await raw("coach/entries", { botId: bot.id, kind: "cardio" }, outsideCookie);
    expect(outside.status).toBe(404);
    const db = asSystem(handles.prisma);
    const [row] = await db.$queryRaw<
      { content: unknown }[]
    >`SELECT content FROM coach_records WHERE "recordId" = ${id}`;
    expect(row).toBeDefined();
    expect(JSON.stringify(row?.content)).not.toContain("179.999");
    await rpc("coach/remove", { botId: bot.id, id, expectedRevision: updated.revision });
  });

  it("previews a history export and imports the chosen category only once", async () => {
    const archive = JSON.stringify({
      ok: true,
      userId: "legacy-owner",
      exportedAt: "2026-01-02T10:00:00Z",
      tables: {
        food_log: [
          {
            id: 18,
            user_id: "legacy-owner",
            logged_at: "2026-01-01T09:00:00Z",
            food_name: "Test breakfast",
            calories: 200,
          },
          {
            id: 19,
            user_id: "someone-else",
            logged_at: "2026-01-01T09:00:00Z",
            food_name: "Other meal",
            calories: 999,
          },
        ],
        runs: [
          {
            id: 20,
            user_id: "legacy-owner",
            started_at: "2026-01-01T10:00:00Z",
            activity_type: "run",
            duration_seconds: 1800,
            distance_meters: 3000,
          },
        ],
      },
    });
    const request = { botId: bot.id, archive };
    const preview = await rpc("coach/previewImport", request);
    expect(preview.counts).toEqual({
      meal: { ready: 1, existing: 0, skipped: 1 },
      cardio: { ready: 1, existing: 0, skipped: 0 },
    });
    const importRequest = {
      ...request,
      kinds: ["meal"] as const,
      fingerprint: preview.fingerprint,
    };
    const normalized = { ...importRequest, kinds: [...importRequest.kinds] };
    expect(await rpc("coach/importHistory", normalized)).toEqual({ imported: 1 });
    expect(await rpc("coach/importHistory", normalized)).toEqual({ imported: 0 });
    expect((await rpc("coach/previewImport", request)).counts.meal.existing).toBe(1);
    expect(await rpc("coach/today", { botId: bot.id, date: "2026-01-01" })).toMatchObject({
      kcal: 200,
      meals: 1,
      cardioMinutes: 0,
    });
  });

  it("round-trips the owner's Coach records through account export and import", async () => {
    const entry = { kind: "check_in", weightKg: null, notes: "Portable check-in" } as const;
    const saved = await save(entry);
    const preferences = { goal: "Build strength", equipment: "Bodyweight", days: 3, minutes: 25 };
    const settings = await rpc("coach/preferences", { botId: bot.id });
    const savedPreferences = await rpc("coach/savePreferences", {
      botId: bot.id,
      expectedRevision: settings?.revision ?? 0,
      preferences,
    });
    const identity = await app.request("/api/auth/confirm-identity", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie, origin },
      body: JSON.stringify({ password: "test-password-123" }),
    });
    expect(identity.status).toBe(200);
    const { token } = await rpc("export/accountToken");
    const archive = await app.request(`/api/account/export?token=${token}`);
    expect(archive.status).toBe(200);
    const imported = await app.request("/api/account/import", {
      method: "POST",
      headers: { "content-type": "application/zip", cookie: outsideCookie, origin },
      body: await archive.arrayBuffer(),
    });
    expect(imported.status, await imported.clone().text()).toBe(200);
    const { spaces } = await imported.json();
    const target = { userId: outsider.userId, spaceId: spaces[0].id };
    const restoredRecord = (recordId: string) =>
      runAsTenant(target, () =>
        handles.prisma.coachRecord.findUnique({
          where: { spaceId_userId_recordId: { ...target, recordId } },
        }),
      );
    const restored = await restoredRecord(saved.id);
    expect(restored).toMatchObject({
      userId: outsider.userId,
      date,
      content: entry,
      revision: saved.revision,
    });
    const restoredPreferences = await restoredRecord(COACH_PREFERENCES_RECORD_ID);
    expect(restoredPreferences).toMatchObject({
      userId: outsider.userId,
      kind: "preferences",
      content: preferences,
      revision: savedPreferences.revision,
    });
  });

  it("tells Coach to reply in the units its owner reads", async () => {
    const units = "pounds, miles and inches";
    const current = await rpc("coach/preferences", { botId: bot.id });
    const save = (preferences: { units: "imperial" | "metric" }, expectedRevision: number) =>
      rpc("coach/savePreferences", { botId: bot.id, preferences, expectedRevision });
    const imperial = await save({ units: "imperial" }, current?.revision ?? 0);
    await askForSummary(bot.id);
    expect(runtime.instructions.get(bot.id)).toContain(units);
    await save({ units: "metric" }, imperial.revision);
    await askForSummary(bot.id);
    expect(runtime.instructions.get(bot.id)).not.toContain(units);
  });
});
