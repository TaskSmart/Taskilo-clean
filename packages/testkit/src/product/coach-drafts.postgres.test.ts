import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type {
  BotTemplateListing,
  CoachLogProposal,
  RpcInput,
  RpcOutput,
  RpcPath,
} from "@rakazo/contracts";
import { COACH_DRAFT_TTL_MS, COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";

const recipe = (name: string) => ({
  name,
  servings: 2,
  instructions: "Simmer.",
  items: [{ name: "Lentils", portion: "200 g", kcal: 700, protein: null, carbs: null, fat: null }],
});
const menu = (name: string): (typeof CoachLogProposal)["_output"] => ({
  kind: "menu",
  name: "Draft menu",
  meals: [{ date: "2026-12-14", recipe: recipe(name), servings: 2 }],
});

describeIntegration("Coach chat drafts", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let outsideCookie: string;
  let botId: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-drafts-test-"));

  async function signup() {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-drafts-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach drafts test",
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

  /** A Coach chat reply holding one draft card, as a propose_coach_* tool leaves it. */
  async function draftCard(proposal: (typeof CoachLogProposal)["_output"], createdAt?: Date) {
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
        ...(createdAt ? { createdAt } : {}),
      },
    });
    return { botId, messageId: message.id, draftId };
  }

  it("saves a reviewed drink as hydration without counting a meal or stacking the phone total", async () => {
    const date = "2026-12-08";
    const card = await draftCard({ kind: "water", ml: 750, date });
    const review = await rpc("coach/reviewLog", card);
    expect(review).toMatchObject({ status: "open", date, entry: { kind: "water", ml: 750 } });
    await rpc("coach/health/import", { botId, source: "ios", date, readings: { waterMl: 500 } });
    expect(await rpc("coach/today", { botId, date })).toMatchObject({ waterMl: 500 });
    await rpc("coach/save", {
      botId,
      id: review.id,
      date,
      entry: review.entry,
      expectedRevision: 0,
      draft: { messageId: card.messageId, draftId: card.draftId },
    });
    expect(await rpc("coach/reviewLog", card)).toMatchObject({
      status: "saved",
      entry: { kind: "water", ml: 750 },
    });
    expect(await rpc("coach/today", { botId, date })).toMatchObject({
      waterMl: 750,
      meals: 0,
      knownItems: 0,
      includesEstimates: false,
    });
  });

  async function plannedNamed(name: string) {
    const planned = await rpc("coach/entries", { botId, kind: "planned_meal" });
    return planned.entries.filter(
      ({ entry }) => entry.kind === "planned_meal" && entry.name === name,
    );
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
    const templates: BotTemplateListing[] = await rpc("bots/templates");
    const template = templates.find((item) => item.id === COACH_TEMPLATE_ID)!;
    const { bot } = await rpc("bots/createFromTemplate", {
      templateId: COACH_TEMPLATE_ID,
      version: template.version,
    });
    botId = bot.id;
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("plans a menu once when its confirm is tapped twice at the same time", async () => {
    const card = await draftCard(menu("Double tap soup"));
    const { meals } = await rpc("coach/nutrition/reviewMenu", card);
    const results = await Promise.all([
      raw("coach/nutrition/saveMenu", { ...card, meals }),
      raw("coach/nutrition/saveMenu", { ...card, meals }),
    ]);
    expect(results.some(({ status }) => status === 200)).toBe(true);
    for (const { status } of results) expect([200, 409]).toContain(status);
    expect(await plannedNamed("Double tap soup")).toHaveLength(1);
  });

  it("saves nothing from a discarded or expired menu", async () => {
    const discarded = await draftCard(menu("Discarded soup"));
    const { meals } = await rpc("coach/nutrition/reviewMenu", discarded);
    expect(await rpc("coach/cancelDraft", discarded)).toEqual({ status: "cancelled" });
    expect(await rpc("coach/nutrition/reviewMenu", discarded)).toMatchObject({
      status: "cancelled",
    });
    expect((await raw("coach/nutrition/saveMenu", { ...discarded, meals })).status).toBe(409);

    const expired = await draftCard(
      menu("Expired soup"),
      new Date(Date.now() - COACH_DRAFT_TTL_MS - 60_000),
    );
    const late = await rpc("coach/nutrition/reviewMenu", expired);
    expect(late.status).toBe("expired");
    expect((await raw("coach/nutrition/saveMenu", { ...expired, meals: late.meals })).status).toBe(
      409,
    );
    expect(await plannedNamed("Discarded soup")).toEqual([]);
    expect(await plannedNamed("Expired soup")).toEqual([]);
  });

  it("keeps a menu card to its owner's Space", async () => {
    const card = await draftCard(menu("Private soup"));
    const { meals } = await rpc("coach/nutrition/reviewMenu", card);
    expect((await raw("coach/nutrition/reviewMenu", card, outsideCookie)).status).toBe(404);
    expect((await raw("coach/nutrition/saveMenu", { ...card, meals }, outsideCookie)).status).toBe(
      404,
    );
    const second = await rpc("spaces/create", { name: "Coach drafts second" });
    expect((await raw("coach/nutrition/reviewMenu", card, ownerCookie, second.id)).status).toBe(
      404,
    );
    expect(
      (await raw("coach/nutrition/saveMenu", { ...card, meals }, ownerCookie, second.id)).status,
    ).toBe(404);
    expect(await plannedNamed("Private soup")).toEqual([]);
  });

  it("saves a recipe draft once on a double tap and nothing after a discard", async () => {
    const recipes = async (name: string) =>
      (await rpc("coach/entries", { botId, kind: "recipe" })).entries.filter(
        ({ entry }) => entry.kind === "recipe" && entry.name === name,
      );
    const card = await draftCard({ kind: "recipe", ...recipe("Double tap dal") });
    const review = await rpc("coach/reviewLog", card);
    const save = {
      botId,
      id: review.id,
      date: review.date!,
      expectedRevision: 0,
      entry: review.entry,
      draft: { messageId: card.messageId, draftId: card.draftId },
    };
    const results = await Promise.all([raw("coach/save", save), raw("coach/save", save)]);
    for (const { status } of results) expect([200, 409]).toContain(status);
    expect(await recipes("Double tap dal")).toHaveLength(1);

    const discarded = await draftCard({ kind: "recipe", ...recipe("Discarded dal") });
    const pending = await rpc("coach/reviewLog", discarded);
    await rpc("coach/cancelDraft", discarded);
    const refused = await raw("coach/save", {
      ...save,
      id: pending.id,
      entry: pending.entry,
      draft: { messageId: discarded.messageId, draftId: discarded.draftId },
    });
    expect(refused.status).toBe(409);
    expect(await recipes("Discarded dal")).toEqual([]);
  });
  it("answers a confirm retried after a lost answer with the record it already saved", async () => {
    const card = await draftCard({ kind: "recipe", ...recipe("Retried dal") });
    const review = await rpc("coach/reviewLog", card);
    const save = {
      botId,
      id: review.id,
      date: review.date!,
      expectedRevision: 0,
      entry: review.entry,
      draft: { messageId: card.messageId, draftId: card.draftId },
    };
    const first = await rpc("coach/save", save);
    const retried = await raw("coach/save", save);
    expect(retried.status, await retried.clone().text()).toBe(200);
    expect((await retried.json()).json).toMatchObject({ id: first.id, revision: first.revision });

    const menuCard = await draftCard(menu("Retried soup"));
    const { meals } = await rpc("coach/nutrition/reviewMenu", menuCard);
    await rpc("coach/nutrition/saveMenu", { ...menuCard, meals });
    const again = await raw("coach/nutrition/saveMenu", { ...menuCard, meals });
    expect(again.status, await again.clone().text()).toBe(200);
    expect(await plannedNamed("Retried soup")).toHaveLength(1);
  });
});
