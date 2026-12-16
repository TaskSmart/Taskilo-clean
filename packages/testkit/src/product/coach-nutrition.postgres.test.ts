import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { createApp } from "@rakazo/api/app";
import type {
  BotTemplateListing,
  CoachLogProposal,
  CoachPayload,
  RpcInput,
  RpcOutput,
  RpcPath,
} from "@rakazo/contracts";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";
const date = "2026-12-11";

const porridge: CoachPayload = {
  kind: "recipe",
  name: "Porridge",
  servings: 4,
  instructions: "",
  items: [
    { name: "Oats", portion: "320 g", kcal: 1200, protein: 40, carbs: null, fat: 24 },
    { name: "Honey", portion: "2 tbsp", kcal: null, protein: null, carbs: null, fat: null },
  ],
};

describeIntegration("Coach nutrition", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let outsideCookie: string;
  let botId: string;
  let outsideBotId: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-nutrition-test-"));

  async function signup() {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-nutrition-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach nutrition test",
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

  async function save(entry: CoachPayload) {
    return rpc("coach/save", { botId, date, entry, id: randomUUID(), expectedRevision: 0 });
  }

  beforeAll(async () => {
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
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

  it("keeps one serving of a recipe as a template without counting it as eaten", async () => {
    const recipe = await save(porridge);
    const before = await rpc("coach/today", { botId, date });
    const template = await rpc("coach/nutrition/saveTemplate", {
      botId,
      id: randomUUID(),
      date,
      sourceId: recipe.id,
    });
    expect(template.entry.items).toEqual([
      { name: "Oats", portion: "80 g", kcal: 300, protein: 10, carbs: null, fat: 6 },
      { name: "Honey", portion: "0.5 tbsp", kcal: null, protein: null, carbs: null, fat: null },
    ]);
    expect(await rpc("coach/today", { botId, date })).toEqual(before);
  });

  it("returns the same template when a save is retried with its id", async () => {
    const recipe = await save(porridge);
    const input = { botId, id: randomUUID(), date, sourceId: recipe.id };
    const first = await rpc("coach/nutrition/saveTemplate", input);
    expect(await rpc("coach/nutrition/saveTemplate", input)).toEqual(first);
    const { entries } = await rpc("coach/entries", { botId, kind: "meal_template" });
    expect(entries.filter((record) => record.id === input.id)).toHaveLength(1);
  });

  it("refuses to template another person's meal", async () => {
    const meal = await save({
      kind: "meal",
      name: "Lunch",
      source: "manual",
      items: [
        { name: "Soup", portion: "1 bowl", kcal: 250, protein: null, carbs: null, fat: null },
      ],
    });
    const res = await raw(
      "coach/nutrition/saveTemplate",
      { botId: outsideBotId, id: randomUUID(), date, sourceId: meal.id },
      outsideCookie,
    );
    expect(res.status).toBe(404);
  });

  it("lists what chosen recipes need beyond pantry stock in comparable units", async () => {
    const recipe = await save({
      kind: "recipe",
      name: "Rice bowl",
      servings: 2,
      instructions: "",
      items: [
        {
          name: "Jasmine rice",
          portion: "300 g",
          kcal: null,
          protein: null,
          carbs: null,
          fat: null,
        },
      ],
    });
    await save({
      kind: "pantry_item",
      name: "jasmine rice",
      quantity: 0.1,
      unit: "kg",
      expiresOn: null,
    });
    const { items } = await rpc("coach/nutrition/recipesShopping", {
      botId,
      date,
      recipes: [{ id: recipe.id, servings: 4 }],
    });
    expect(items).toEqual([{ name: "Jasmine rice", quantity: 500, unit: "g", have: null }]);
  });

  it("refuses a receipt already saved as another trip", async () => {
    const entry = {
      kind: "shopping_trip" as const,
      store: "Corner shop",
      source: "receipt" as const,
      receipt: "a".repeat(64),
      items: [{ name: "Milk", quantity: 1, unit: "l", price: 1.2 }],
    };
    const first = { botId, date, id: randomUUID(), expectedRevision: 0, entry };
    await rpc("coach/nutrition/saveTrip", first);
    await rpc("coach/nutrition/saveTrip", first);
    const again = await raw("coach/nutrition/saveTrip", { ...first, id: randomUUID() });
    expect(again.status).toBe(409);
  });

  it("stocks bought items once in the pantry's unit without counting anything as eaten", async () => {
    const flourId = randomUUID();
    await rpc("coach/save", {
      botId,
      date,
      id: flourId,
      expectedRevision: 0,
      entry: { kind: "pantry_item", name: "Bread flour", quantity: 1, unit: "kg", expiresOn: null },
    });
    const before = await rpc("coach/today", { botId, date });
    const trip = await rpc("coach/nutrition/saveTrip", {
      botId,
      date,
      id: randomUUID(),
      expectedRevision: 0,
      entry: {
        kind: "shopping_trip",
        store: "",
        source: "manual",
        items: [{ name: "bread flour", quantity: 500, unit: "g", price: null }],
      },
    });
    const stocked = await rpc("coach/nutrition/stockTrip", {
      botId,
      id: trip.id,
      expectedRevision: trip.revision,
      names: ["bread flour"],
    });
    expect(stocked.entry.items[0]?.stocked).toBe(true);
    await rpc("coach/nutrition/stockTrip", {
      botId,
      id: trip.id,
      expectedRevision: stocked.revision,
      names: ["bread flour"],
    });
    const flour = await rpc("coach/entry", { botId, id: flourId });
    expect(flour?.entry).toMatchObject({ quantity: 1.5, unit: "kg" });
    expect(await rpc("coach/today", { botId, date })).toEqual(before);
  });

  /** A Coach chat reply holding one draft card, as a propose_coach_* tool leaves it. */
  async function draftCard(proposal: (typeof CoachLogProposal)["_output"]) {
    await rpc("threads/get", { botId });
    const db = asSystem(handles.prisma);
    const { id: threadId } = await db.thread.findFirstOrThrow({ where: { botId, groupId: null } });
    const { nextMessageSeq } = await db.thread.update({
      where: { id: threadId },
      data: { nextMessageSeq: { increment: 1 } },
    });
    const draftId = randomUUID();
    const message = await db.message.create({
      data: {
        threadId,
        seq: nextMessageSeq - 1,
        role: "bot",
        botId,
        blocks: [{ kind: "coach_log", id: draftId, proposal }],
      },
    });
    return { botId, messageId: message.id, draftId };
  }

  const draftedRecipe = (name: string) => ({
    name,
    servings: 2,
    instructions: "Simmer.",
    items: [
      { name: "Lentils", portion: "200 g", kcal: 700, protein: null, carbs: null, fat: null },
    ],
  });

  /** A Coach chat reply holding a menu card, as the propose_coach_menu tool leaves it. */
  function menuCard(meals: { date: string; name: string; servings: number }[]) {
    return draftCard({
      kind: "menu",
      name: "Test menu",
      meals: meals.map(({ date, name, servings }) => ({
        date,
        recipe: draftedRecipe(name),
        servings,
      })),
    });
  }

  it("saves a drafted recipe only once its owner confirms it", async () => {
    const card = await draftCard({ kind: "recipe", ...draftedRecipe("Drafted dal") });
    const recipes = async () =>
      (await rpc("coach/entries", { botId, kind: "recipe" })).entries.filter(
        ({ entry }) => entry.kind === "recipe" && entry.name === "Drafted dal",
      );
    expect((await raw("coach/reviewLog", card, outsideCookie)).status).toBe(404);
    const review = await rpc("coach/reviewLog", card);
    expect(review).toMatchObject({
      status: "open",
      revision: 0,
      entry: { kind: "recipe", name: "Drafted dal", servings: 2, instructions: "Simmer." },
    });
    expect(await recipes()).toEqual([]);
    const before = await rpc("coach/today", { botId, date: review.date! });
    const saved = await rpc("coach/save", {
      botId,
      id: review.id,
      date: review.date!,
      expectedRevision: 0,
      entry: review.entry.kind === "recipe" ? { ...review.entry, servings: 4 } : review.entry,
      draft: { messageId: card.messageId, draftId: card.draftId },
    });
    expect(await recipes()).toEqual([expect.objectContaining({ id: saved.id })]);
    expect(await rpc("coach/reviewLog", card)).toMatchObject({
      status: "saved",
      entry: { kind: "recipe", servings: 4 },
    });
    expect(await rpc("coach/today", { botId, date: review.date! })).toEqual(before);
  });

  it("saves a confirmed menu's new recipes and planned meals once, and nothing before", async () => {
    const saved = await save({ ...porridge, name: "Menu porridge" });
    const card = await menuCard([
      { date: "2026-12-14", name: "menu PORRIDGE", servings: 2 },
      { date: "2026-12-14", name: "Menu lentil soup", servings: 3 },
      { date: "2026-12-15", name: "Menu lentil soup", servings: 1 },
    ]);
    const entries = async () => {
      const recipes = await rpc("coach/entries", { botId, kind: "recipe" });
      const planned = await rpc("coach/entries", { botId, kind: "planned_meal" });
      return {
        soups: recipes.entries.filter(
          ({ entry }) => entry.kind === "recipe" && entry.name === "Menu lentil soup",
        ),
        planned: planned.entries.filter(
          ({ entry }) => entry.kind === "planned_meal" && entry.name.startsWith("Menu"),
        ),
      };
    };
    expect((await raw("coach/nutrition/reviewMenu", card, outsideCookie)).status).toBe(404);
    const review = await rpc("coach/nutrition/reviewMenu", card);
    expect(review).toMatchObject({ status: "open", name: "Test menu" });
    expect(review.meals.map(({ recipeId }) => recipeId)).toEqual([saved.id, null, null]);
    expect(await entries()).toEqual({ soups: [], planned: [] });

    const meals = review.meals.map((meal, index) =>
      index === 0 ? { ...meal, servings: 4 } : meal,
    );
    expect(await rpc("coach/nutrition/saveMenu", { ...card, meals })).toEqual({ planned: 3 });
    expect(await rpc("coach/nutrition/saveMenu", { ...card, meals })).toEqual({ planned: 0 });
    const { soups, planned } = await entries();
    expect(soups).toHaveLength(1);
    expect(
      planned
        .map(({ date, entry }) =>
          entry.kind === "planned_meal" ? [date, entry.recipeId, entry.servings] : null,
        )
        .sort(),
    ).toEqual(
      [
        ["2026-12-14", saved.id, 4],
        ["2026-12-14", soups[0]!.id, 3],
        ["2026-12-15", soups[0]!.id, 1],
      ].sort(),
    );
    expect(await rpc("coach/nutrition/reviewMenu", card)).toMatchObject({ status: "saved" });
    expect(await rpc("coach/today", { botId, date: "2026-12-14" })).toMatchObject({ meals: 0 });
  });

  describe("food totals", () => {
    const meal = (
      items: { kcal: number | null; protein?: number | null }[],
      source: "manual" | "text_estimate" = "manual",
    ): CoachPayload => ({
      kind: "meal",
      name: "Totals test meal",
      source,
      time: "12:30",
      items: items.map(({ kcal, protein = null }, index) => ({
        name: `Food ${index + 1}`,
        portion: "",
        kcal,
        protein,
        carbs: null,
        fat: null,
      })),
    });
    const logOn = (day: string, entry: CoachPayload) =>
      rpc("coach/save", { botId, date: day, entry, id: randomUUID(), expectedRevision: 0 });

    it("replaces an estimate with its correction instead of adding both", async () => {
      const day = "2026-11-04";
      const estimate = await logOn(day, meal([{ kcal: 600 }], "text_estimate"));
      expect(await rpc("coach/today", { botId, date: day })).toMatchObject({
        kcal: 600,
        estimatedKcal: 600,
        includesEstimates: true,
      });
      await rpc("coach/save", {
        botId,
        date: day,
        id: estimate.id,
        expectedRevision: estimate.revision,
        entry: meal([{ kcal: 450 }]),
      });
      expect(await rpc("coach/today", { botId, date: day })).toMatchObject({
        kcal: 450,
        knownItems: 1,
        meals: 1,
        estimatedKcal: 0,
        includesEstimates: false,
      });
    });

    it("leaves a meal this release cannot read out of the totals and says so", async () => {
      const day = "2026-11-05";
      await logOn(day, meal([{ kcal: 200 }]));
      const { userId, spaceId } = await rpc("me");
      await asSystem(handles.prisma).coachRecord.create({
        data: {
          userId,
          spaceId,
          recordId: randomUUID(),
          kind: "meal",
          date: day,
          content: { kind: "meal", name: "Newer meal", portions: "two" },
        },
      });
      expect(await rpc("coach/today", { botId, date: day })).toMatchObject({
        kcal: 200,
        meals: 1,
        unreadableMeals: 1,
      });
      const listed = await rpc("coach/entries", { botId, kind: "meal", from: day, through: day });
      expect(listed.entries.map(({ entry }) => entry.kind === "meal" && entry.name)).toEqual([
        "Totals test meal",
      ]);
    });
  });

  describe("trip corrections", () => {
    async function pantryAmount(name: string) {
      const { entries } = await rpc("coach/entries", { botId, kind: "pantry_item" });
      return entries.flatMap(({ entry }) =>
        entry.kind === "pantry_item" && entry.name === name ? [[entry.quantity, entry.unit]] : [],
      );
    }
    const trip = (quantity: number) => ({
      kind: "shopping_trip" as const,
      store: "",
      source: "manual" as const,
      items: [{ name: "Correction rice", quantity, unit: "g", price: null }],
    });

    it("stocks the corrected amount when a trip is fixed before stocking", async () => {
      const first = await rpc("coach/nutrition/saveTrip", {
        botId,
        date,
        id: randomUUID(),
        expectedRevision: 0,
        entry: trip(500),
      });
      const fixed = await rpc("coach/nutrition/saveTrip", {
        botId,
        date,
        id: first.id,
        expectedRevision: first.revision,
        entry: trip(750),
      });
      await rpc("coach/nutrition/stockTrip", {
        botId,
        id: fixed.id,
        expectedRevision: fixed.revision,
        names: ["Correction rice"],
      });
      expect(await pantryAmount("Correction rice")).toEqual([[750, "g"]]);
    });

    it("keeps a stocked item stocked when a correction leaves the flag out", async () => {
      const saved = await rpc("coach/nutrition/saveTrip", {
        botId,
        date,
        id: randomUUID(),
        expectedRevision: 0,
        entry: { ...trip(200), items: [{ ...trip(200).items[0]!, name: "Correction beans" }] },
      });
      const stocked = await rpc("coach/nutrition/stockTrip", {
        botId,
        id: saved.id,
        expectedRevision: saved.revision,
        names: ["Correction beans"],
      });
      const corrected = await rpc("coach/nutrition/saveTrip", {
        botId,
        date,
        id: saved.id,
        expectedRevision: stocked.revision,
        entry: { ...trip(300), items: [{ ...trip(300).items[0]!, name: "Correction beans" }] },
      });
      expect(corrected.entry.items[0]).toMatchObject({ quantity: 300, stocked: true });
      await rpc("coach/nutrition/stockTrip", {
        botId,
        id: saved.id,
        expectedRevision: corrected.revision,
        names: ["Correction beans"],
      });
      expect(await pantryAmount("Correction beans")).toEqual([[200, "g"]]);
    });

    it("keeps one trip when a receipt save is retried with its id", async () => {
      const input = {
        botId,
        date,
        id: randomUUID(),
        expectedRevision: 0,
        entry: {
          ...trip(1),
          source: "receipt" as const,
          receipt: "b".repeat(64),
          items: [{ name: "Retry tea", quantity: 1, unit: "", price: 3.5 }],
        },
      };
      const first = await rpc("coach/nutrition/saveTrip", input);
      expect(await rpc("coach/nutrition/saveTrip", input)).toEqual(first);
      const { entries } = await rpc("coach/entries", { botId, kind: "shopping_trip" });
      expect(entries.filter(({ id }) => id === first.id)).toHaveLength(1);
    });
  });
});
