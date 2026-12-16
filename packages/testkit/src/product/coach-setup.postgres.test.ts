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

describeIntegration("Coach discovery and setup", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let cookie: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-setup-test-"));

  function raw(path: RpcPath, input: unknown) {
    return app.request(`/rpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin },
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

  async function builtInChecks(botId: string) {
    return (await rpc("routines/list", { botId })).filter((routine) => routine.builtIn);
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
        email: `coach-setup-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach setup test",
      }),
    });
    expect(res.status).toBeLessThan(400);
    cookie = sessionCookieHeader(res);
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("previews Coach before anything exists, then logs without any setup first", async () => {
    const preview = await coachListing();
    expect(preview).toMatchObject({ botId: null });
    expect(preview.sample.length).toBeGreaterThan(0);
    const { bot, created } = await createCoach();
    expect(created).toBe(true);
    expect((await coachListing()).botId).toBe(bot.id);
    expect(await rpc("coach/preferences", { botId: bot.id })).toBeNull();
    const checks = await builtInChecks(bot.id);
    expect(checks).toHaveLength(2);
    expect(checks.every(({ active }) => !active)).toBe(true);
    await rpc("coach/save", {
      botId: bot.id,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: { kind: "water", ml: 250 },
    });
    expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({ waterMl: 250 });
  });

  it("changes units without plan setup and keeps what was logged", async () => {
    const botId = (await coachListing()).botId!;
    await rpc("coach/save", {
      botId,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: { kind: "check_in", weightKg: 80, notes: "" },
    });
    const imperial = await rpc("coach/savePreferences", {
      botId,
      preferences: { units: "imperial" },
      expectedRevision: 0,
    });
    expect(imperial).toEqual({ preferences: { units: "imperial" }, revision: 1 });
    expect(
      await rpc("coach/savePreferences", {
        botId,
        preferences: { units: "metric" },
        expectedRevision: 1,
      }),
    ).toEqual({ preferences: { units: "metric" }, revision: 2 });
    expect(await rpc("coach/today", { botId, date })).toMatchObject({ weightKg: 80 });
  });

  it("reopens the owner's history in a Coach created after the first was archived", async () => {
    const first = (await coachListing()).botId!;
    const meal = await rpc("coach/save", {
      botId: first,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: {
        kind: "meal",
        name: "Kept breakfast",
        source: "manual",
        items: [
          { name: "Oats", portion: "80 g", kcal: 300, protein: null, carbs: null, fat: null },
        ],
      },
    });
    await rpc("bots/archive", { botId: first });
    expect((await coachListing()).botId).toBeNull();
    const replacement = await createCoach();
    expect(replacement.bot.id).not.toBe(first);
    const meals = await rpc("coach/entries", { botId: replacement.bot.id, kind: "meal" });
    expect(meals.entries.map(({ id }) => id)).toContain(meal.id);
    expect(await rpc("coach/today", { botId: replacement.bot.id, date })).toMatchObject({
      meals: 1,
      waterMl: 250,
    });
    const checks = await builtInChecks(replacement.bot.id);
    expect(checks).toHaveLength(2);
    expect(checks.every(({ active }) => !active)).toBe(true);
    expect((await raw("coach/entries", { botId: first, kind: "meal" })).status).toBe(404);
  });
});
