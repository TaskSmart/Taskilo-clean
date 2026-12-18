import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { createApp } from "@rakazo/api/app";
import type {
  Bot,
  BotTemplateListing,
  CoachReportData,
  RpcInput,
  RpcOutput,
  RpcPath,
} from "@rakazo/contracts";
import { COACH_REPORT_SOURCE_ID, COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";

describeIntegration("Coach device health", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let outsideCookie: string;
  let bot: Bot;
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-health-test-"));

  async function signup() {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: `coach-health-${randomUUID()}@rakazo.test`,
        password: "test-password-123",
        name: "Coach health test",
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
    input: RpcInput<P>,
    cookie?: string,
  ): Promise<RpcOutput<P>> {
    const res = await raw(path, input, cookie);
    const text = await res.text();
    expect(res.status, `${path}: ${text}`).toBe(200);
    return JSON.parse(text).json;
  }

  const entries = (kind: RpcInput<"coach/entries">["kind"], date: string) =>
    rpc("coach/entries", { botId: bot.id, kind, from: date, through: date });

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
    const templates: BotTemplateListing[] = await rpc("bots/templates", undefined);
    const template = templates.find((item) => item.id === COACH_TEMPLATE_ID);
    ({ bot } = await rpc("bots/createFromTemplate", {
      templateId: COACH_TEMPLATE_ID,
      version: template!.version,
    }));
  }, 30_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("replaces a day's import on retry and keeps one record per metric and source", async () => {
    const date = "2026-12-01";
    const readings = { steps: 7000, distanceMeters: 5200.4, sleepMinutes: 410, weightKg: 72.4 };
    const first = await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date,
      readings,
    });
    expect(first).toEqual({ saved: 4, unchanged: 0, matched: 0 });
    const retry = await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date,
      readings,
    });
    expect(retry).toEqual({ saved: 0, unchanged: 4, matched: 0 });
    const updated = await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date,
      readings: { ...readings, steps: 7400 },
    });
    expect(updated).toEqual({ saved: 1, unchanged: 3, matched: 0 });
    const steps = await entries("steps", date);
    expect(steps.entries).toEqual([
      expect.objectContaining({
        id: `steps:ios:${date}`,
        revision: 2,
        entry: { kind: "steps", steps: 7400, source: "ios" },
      }),
    ]);
    expect((await entries("distance", date)).entries).toEqual([
      expect.objectContaining({ entry: { kind: "distance", meters: 5200, source: "ios" } }),
    ]);
    expect((await entries("check_in", date)).entries).toHaveLength(1);
    const [sleep] = (await entries("sleep", date)).entries;
    await rpc("coach/remove", { botId: bot.id, id: sleep!.id, expectedRevision: sleep!.revision });
    expect((await rpc("coach/today", { botId: bot.id, date })).sleepMinutes).toBeNull();
  });

  it("leaves out a workout already logged by hand that day, also on later imports", async () => {
    const date = "2026-12-02";
    await rpc("coach/save", {
      botId: bot.id,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: {
        kind: "cardio",
        name: "Morning run",
        minutes: 30,
        kilometers: 5,
        intervals: [],
        notes: "",
      },
    });
    const workouts = [
      { id: "run-sample-1", name: "Running", minutes: 31.5, kilometers: 5.1 },
      { id: "ride-sample-2", name: "Cycling", minutes: 62, kilometers: 21 },
    ];
    const input = { botId: bot.id, source: "android" as const, date, readings: { workouts } };
    expect(await rpc("coach/health/import", input)).toEqual({ saved: 1, unchanged: 0, matched: 1 });
    expect(await rpc("coach/health/import", input)).toEqual({ saved: 0, unchanged: 1, matched: 1 });
    const cardio = (await entries("cardio", date)).entries;
    expect(cardio.map(({ id }) => id).sort()).toEqual(
      [expect.any(String), "workouts:android:ride-sample-2"].sort(),
    );
    expect(await rpc("coach/today", { botId: bot.id, date })).toMatchObject({ cardioMinutes: 92 });
  });

  it("lists a day's imports by source, ignores what a platform cannot supply, and forgets a metric", async () => {
    const date = "2026-12-03";
    await rpc("coach/health/import", {
      botId: bot.id,
      source: "android",
      date,
      readings: { weightKg: 70.2, waistCm: 80, activeKcal: 350.4 },
    });
    await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date,
      readings: { weightKg: 70.5, waistCm: 81, waterMl: 750, restingHeartRate: 60 },
    });
    const { values } = await rpc("coach/health/day", { botId: bot.id, date });
    expect(values).toEqual(
      expect.arrayContaining([
        { metric: "weight", source: "android", value: 70.2 },
        { metric: "active_energy", source: "android", value: 350 },
        { metric: "weight", source: "ios", value: 70.5 },
        { metric: "waist", source: "ios", value: 81 },
        { metric: "hydration", source: "ios", value: 750 },
        { metric: "resting_heart_rate", source: "ios", value: 60 },
      ]),
    );
    expect(values).toHaveLength(6);
    expect(
      await rpc("coach/health/forget", { botId: bot.id, source: "android", metric: "weight" }),
    ).toEqual({ removed: 1 });
    const after = await rpc("coach/health/day", { botId: bot.id, date });
    expect(after.values.filter(({ metric }) => metric === "weight")).toEqual([
      { metric: "weight", source: "ios", value: 70.5 },
    ]);
  });

  it("trends measurements by day, a typed value over an imported one, with the phone named", async () => {
    await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date: "2026-11-20",
      readings: { weightKg: 71 },
    });
    await rpc("coach/save", {
      botId: bot.id,
      id: randomUUID(),
      date: "2026-11-20",
      expectedRevision: 0,
      entry: { kind: "check_in", weightKg: 70, hipCm: 95, notes: "" },
    });
    await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date: "2026-11-25",
      readings: { weightKg: 70.8 },
    });
    const { measurements } = await rpc("coach/health/trends", {
      botId: bot.id,
      through: "2026-11-30",
      days: 30,
    });
    expect(measurements).toEqual([
      {
        measurement: "weight",
        points: [
          { date: "2026-11-20", value: 70, source: null },
          { date: "2026-11-25", value: 70.8, source: "ios" },
        ],
      },
      { measurement: "hip", points: [{ date: "2026-11-20", value: 95, source: null }] },
    ]);
  });

  it("saves recovery and a drink, and lists them on their day", async () => {
    const date = "2026-11-21";
    const save = (entry: RpcInput<"coach/save">["entry"]) =>
      rpc("coach/save", { botId: bot.id, id: randomUUID(), date, expectedRevision: 0, entry });
    await save({
      kind: "recovery",
      energy: 2,
      soreness: 4,
      stress: null,
      restingHeartRate: 58,
      notes: "",
    });
    await save({ kind: "water", ml: 300, drink: "coffee" });
    expect((await entries("recovery", date)).entries).toEqual([
      expect.objectContaining({ entry: expect.objectContaining({ energy: 2, soreness: 4 }) }),
    ]);
    expect((await entries("water", date)).entries).toEqual([
      expect.objectContaining({ entry: { kind: "water", ml: 300, drink: "coffee" } }),
    ]);
  });

  it("keeps a typed correction over a later import on Today, Progress, trends and reports", async () => {
    const date = "2026-11-10";
    const imported = { weightKg: 72, sleepMinutes: 400 };
    await rpc("coach/health/import", { botId: bot.id, source: "ios", date, readings: imported });
    const correction = randomUUID();
    await rpc("coach/save", {
      botId: bot.id,
      id: correction,
      date,
      expectedRevision: 0,
      entry: { kind: "check_in", weightKg: 71.4, notes: "" },
    });
    await rpc("coach/save", {
      botId: bot.id,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: { kind: "sleep", minutes: 450, quality: null, notes: "" },
    });
    // The phone is imported again after the correction, so its records are now the newest.
    await rpc("coach/health/import", {
      botId: bot.id,
      source: "ios",
      date,
      readings: { weightKg: 72.3, sleepMinutes: 410 },
    });
    const today = await rpc("coach/today", { botId: bot.id, date });
    expect(today).toMatchObject({ weightKg: 71.4, sleepMinutes: 450 });
    expect(today.healthSources).not.toHaveProperty("weight");
    expect(today.healthSources).not.toHaveProperty("sleep");
    const progress = await rpc("coach/progress", { botId: bot.id, through: date, days: 7 });
    expect(progress.days[0]).toMatchObject({ weightKg: 71.4, sleepMinutes: 450 });
    const { measurements } = await rpc("coach/health/trends", {
      botId: bot.id,
      through: date,
      days: 30,
    });
    expect(measurements.find(({ measurement }) => measurement === "weight")?.points).toEqual([
      { date, value: 71.4, source: null },
    ]);
    const { pageId } = await rpc("coach/saveReport", {
      botId: bot.id,
      title: "Weight",
      metric: "weightKg",
      from: date,
      through: date,
      labels: {
        metric: "Weight",
        unit: "kg",
        total: "Total",
        average: "Average",
        entries: "Entries",
        date: "Date",
        entry: "Entry",
        empty: "Nothing recorded",
        partial: "Some items have no value.",
      },
    });
    try {
      const page = await rpc("pages/get", { pageId });
      const source = page.sources?.[COACH_REPORT_SOURCE_ID];
      if (!source) throw new Error("Missing Coach report source");
      const report = (source as { value: CoachReportData }).value;
      expect(report.days).toEqual([expect.objectContaining({ date, value: 71.4 })]);
      expect(report.entries).toEqual([expect.objectContaining({ id: correction, value: 71.4 })]);
    } finally {
      await rpc("pages/remove", { pageId });
    }
  });

  it("shows a report saved in imperial units in pounds while the record stays in kilograms", async () => {
    const date = "2026-11-12";
    const id = randomUUID();
    await rpc("coach/save", {
      botId: bot.id,
      id,
      date,
      expectedRevision: 0,
      entry: { kind: "check_in", weightKg: 100, notes: "" },
    });
    const { pageId } = await rpc("coach/saveReport", {
      botId: bot.id,
      title: "Weight",
      metric: "weightKg",
      from: date,
      through: date,
      units: "imperial",
      labels: {
        metric: "Weight",
        unit: "lb",
        total: "Total",
        average: "Average",
        entries: "Entries",
        date: "Date",
        entry: "Entry",
        empty: "Nothing recorded",
        partial: "Some items have no value.",
      },
    });
    try {
      const page = await rpc("pages/get", { pageId });
      const source = page.sources?.[COACH_REPORT_SOURCE_ID];
      if (!source) throw new Error("Missing Coach report source");
      const report = (source as { value: CoachReportData }).value;
      expect(report.days[0]?.value).toBeCloseTo(220.46, 2);
      expect(report.entries[0]?.value).toBeCloseTo(220.46, 2);
      expect(report.average).toBeCloseTo(220.46, 2);
      expect((await rpc("coach/entry", { botId: bot.id, id }))?.entry).toMatchObject({
        weightKg: 100,
      });
    } finally {
      await rpc("pages/remove", { pageId });
    }
  });

  it("refuses an import into someone else's Coach", async () => {
    const res = await raw(
      "coach/health/import",
      { botId: bot.id, source: "ios", date: "2026-12-04", readings: { steps: 10 } },
      outsideCookie,
    );
    expect(res.status).toBe(404);
  });
});
