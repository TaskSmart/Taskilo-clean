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

describeIntegration("Coach program import", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let cookie: string;
  let botId: string;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-programs-test-"));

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
        email: `coach-programs-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach programs test",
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

  const program = [
    "Program: Imported strength",
    "Day 1: Upper (40 min)",
    "- Bench press 3x8 rest 90s",
    "- Barbell row 3x10",
    "Day 2: Lower",
    "- Squat 5 sets of 5 rest 2 min",
    "Warm up first and stretch",
  ].join("\n");

  async function plansNamed(name: string) {
    const plans = await rpc("coach/entries", { botId, kind: "plan" });
    return plans.entries.filter(({ entry }) => entry.kind === "plan" && entry.name === name);
  }

  it("reads a pasted program into an unsaved plan, and saves it once when the owner confirms", async () => {
    const { plan, skipped } = await rpc("coach/training/importProgram", { botId, text: program });
    expect(skipped).toEqual(["Warm up first and stretch"]);
    expect(plan).toMatchObject({ status: "open", revision: 0 });
    if (plan.entry.kind !== "plan") throw new Error("Expected a plan");
    expect(plan.entry).toMatchObject({ name: "Imported strength", active: false });
    expect(plan.entry.days.map(({ name, minutes }) => [name, minutes])).toEqual([
      ["Day 1: Upper", 40],
      ["Day 2: Lower", 45],
    ]);
    expect(plan.entry.days[1]!.exercises[0]).toMatchObject({
      exerciseName: "Squat",
      sets: 5,
      reps: 5,
      restSeconds: 120,
    });
    expect(
      plan.entry.days.flatMap(({ exercises }) => exercises).every(({ exerciseId }) => exerciseId),
    ).toBe(true);
    expect(await plansNamed("Imported strength")).toEqual([]);

    const save = { botId, id: plan.id, date, expectedRevision: 0, entry: plan.entry };
    const saved = await rpc("coach/save", save);
    expect(await rpc("coach/save", save)).toMatchObject({ id: saved.id, revision: saved.revision });
    expect(await plansNamed("Imported strength")).toHaveLength(1);
  });

  it("keeps a day's weekdays through import and save, and refuses impossible ones", async () => {
    const { plan } = await rpc("coach/training/importProgram", {
      botId,
      text: "Program: Weekday split\nMon & Thu: Upper\nBench press 3x8\nWednesday\nSquat 3x5",
    });
    if (plan.entry.kind !== "plan") throw new Error("Expected a plan");
    expect(plan.entry.days.map(({ weekdays }) => weekdays)).toEqual([[1, 4], [3]]);
    const save = (days: typeof plan.entry.days) =>
      raw("coach/save", {
        botId,
        id: randomUUID(),
        date,
        expectedRevision: 0,
        entry: { ...plan.entry, days },
      });
    const saved = await save(plan.entry.days);
    expect(saved.status).toBe(200);
    expect((await saved.json()).json.entry.days[0].weekdays).toEqual([1, 4]);
    const first = plan.entry.days[0]!;
    expect((await save([{ ...first, weekdays: [7] }])).status).toBe(400);
    expect((await save([{ ...first, weekdays: [1, 1] }])).status).toBe(400);
  });

  it("files a set typed offline under the catalog exercise or one id per name", async () => {
    const { exercises } = await rpc("coach/catalog", { botId, query: "squat", offset: 0 });
    const catalogSquat = exercises[0]!;
    const set = (name: string) => ({
      exerciseId: `name:${name}`,
      exerciseName: name,
      reps: 5,
      kg: 60,
      done: true,
    });
    const save = {
      botId,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: {
        kind: "workout" as const,
        name: "Typed offline",
        status: "complete" as const,
        sets: [set(catalogSquat.name), set("Backyard sled push")],
      },
    };
    const saved = await rpc("coach/save", save);
    if (saved.entry.kind !== "workout") throw new Error("Expected a workout");
    const [squat, sled] = saved.entry.sets;
    expect(squat?.exerciseId).toBe(catalogSquat.id);
    expect(sled?.exerciseId).toMatch(/^plan:[0-9a-f]{64}$/);
    expect(await rpc("coach/save", save)).toMatchObject({ id: saved.id, revision: saved.revision });
  });

  it("refuses text with no exercises and another person's Coach", async () => {
    const empty = await raw("coach/training/importProgram", {
      botId,
      text: "Rest well\nDrink water",
    });
    expect(empty.status).toBe(400);
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-programs-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach programs outsider",
      }),
    });
    const outsider = sessionCookieHeader(res);
    expect(
      (await raw("coach/training/importProgram", { botId, text: program }, outsider)).status,
    ).toBe(404);
  });
});
