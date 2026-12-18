import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type { BotTemplateListing, RpcInput, RpcOutput, RpcPath } from "@rakazo/contracts";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";
const date = "2026-12-09";

describeIntegration("Coach food totals", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let cookie: string;
  let botId: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-totals-test-"));

  function raw(path: RpcPath, input: unknown, as = cookie) {
    return app.request(`/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: as, origin },
      body: JSON.stringify({ json: input }),
    });
  }

  async function rpc<P extends RpcPath>(path: P, input?: RpcInput<P>): Promise<RpcOutput<P>> {
    const res = await raw(path, input ?? {});
    const text = await res.text();
    expect(res.status, `${path}: ${text}`).toBe(200);
    return JSON.parse(text).json;
  }

  async function coachListing() {
    const templates: BotTemplateListing[] = await rpc("bots/templates");
    return templates.find(({ id }) => id === COACH_TEMPLATE_ID)!;
  }

  async function createCoach() {
    const { version } = await coachListing();
    return rpc("bots/createFromTemplate", { templateId: COACH_TEMPLATE_ID, version });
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
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-totals-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach totals test",
      }),
    });
    expect(res.status).toBeLessThan(400);
    cookie = sessionCookieHeader(res);
    botId = (await createCoach()).bot.id;
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  const item = (name: string, kcal: number | null) => ({
    name,
    portion: "",
    kcal,
    protein: null,
    carbs: null,
    fat: null,
  });

  function logMeal(day: string, items: ReturnType<typeof item>[]) {
    return rpc("coach/save", {
      botId,
      id: randomUUID(),
      date: day,
      expectedRevision: 0,
      entry: { kind: "meal", name: "Totals meal", source: "manual", items },
    });
  }

  it("tells an empty day, a zero-calorie meal and a meal of unknown calories apart", async () => {
    expect(await rpc("coach/today", { botId, date: "2026-11-01" })).toMatchObject({
      kcal: 0,
      meals: 0,
      knownItems: 0,
      unknownItems: 0,
    });
    await logMeal("2026-11-02", [item("Black coffee", 0)]);
    expect(await rpc("coach/today", { botId, date: "2026-11-02" })).toMatchObject({
      kcal: 0,
      meals: 1,
      knownItems: 1,
      unknownItems: 0,
    });
    await logMeal("2026-11-03", [item("Street food", null)]);
    expect(await rpc("coach/today", { botId, date: "2026-11-03" })).toMatchObject({
      kcal: 0,
      meals: 1,
      knownItems: 0,
      unknownItems: 1,
    });
    await logMeal("2026-11-04", [item("Toast", 180), item("Jam", null)]);
    expect(await rpc("coach/today", { botId, date: "2026-11-04" })).toMatchObject({
      kcal: 180,
      knownItems: 1,
      unknownItems: 1,
    });
  });

  it("reopens walking energy without adding it to meals or the device total", async () => {
    const day = "2026-10-28";
    const id = randomUUID();
    const energy = { source: "walking_estimate" as const, kcal: 98 };
    await rpc("coach/save", {
      botId,
      id,
      date: day,
      expectedRevision: 0,
      entry: {
        kind: "cardio",
        name: "Walk",
        exerciseId: "walk",
        minutes: 30,
        kilometers: 2.4,
        energy,
        intervals: [],
        notes: "",
      },
    });
    expect(await rpc("coach/entry", { botId, id })).toMatchObject({ entry: { energy } });
    expect(await rpc("coach/today", { botId, date: day })).toMatchObject({ kcal: 0, meals: 0 });
    expect(await rpc("coach/health/day", { botId, date: day })).toMatchObject({ values: [] });
  });

  it("keeps energy burned on a phone out of what was eaten", async () => {
    await logMeal(date, [item("Rice bowl", 650)]);
    await rpc("coach/health/import", {
      botId,
      source: "android",
      date,
      readings: { activeKcal: 480 },
    });
    expect(await rpc("coach/today", { botId, date })).toMatchObject({
      kcal: 650,
      activeKcal: 480,
      knownItems: 1,
    });
  });
});
