import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScriptedAgentRuntime } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import type { BotTemplateListing, RpcInput, RpcOutput, RpcPath } from "@rakazo/contracts";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { createDb, isCiphertext, runAsTenant, SEALED_FIELD } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const origin = "http://127.0.0.1:5173";
const date = "2026-12-09";
const password = "test-password-123";
/** Text that only a decrypted record could contain. */
const marker = "Privacy marker";
const route = {
  points: [
    { latitude: 51.5, longitude: -0.12, timestamp: 1_765_000_000_000, startsSegment: true },
    { latitude: 51.5, longitude: -0.11, timestamp: 1_765_000_300_000, startsSegment: false },
  ],
};

/** True when a stored value is the sealed envelope alone, with no readable field beside it. */
function sealedOnly(content: unknown): boolean {
  if (!content || typeof content !== "object" || Array.isArray(content)) return false;
  const keys = Object.keys(content);
  return (
    keys.length === 1 &&
    keys[0] === SEALED_FIELD &&
    isCiphertext((content as Record<string, unknown>)[SEALED_FIELD])
  );
}

describeIntegration("Coach privacy and lifecycle", () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
  let handles: Awaited<ReturnType<typeof createApp>>;
  let ownerCookie: string;
  let owner: { userId: string; spaceId: string };
  let outsideCookie: string;
  let botId: string;
  /** Every kind the workstreams added, by the record id it was saved under. */
  const seeded = new Map<string, string>();
  const dataDir = mkdtempSync(join(tmpdir(), "rakazo-coach-privacy-test-"));

  let outsideEmail: string;

  async function signup(email = `coach-privacy-${randomUUID()}@rakazo.test`) {
    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email,
        password,
        name: "Coach privacy test",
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
    spaceId?: string,
  ): Promise<RpcOutput<P>> {
    const res = await raw(path, input ?? {}, cookie, spaceId);
    const text = await res.text();
    expect(res.status, `${path}: ${text}`).toBe(200);
    return JSON.parse(text).json;
  }

  async function createCoach(cookie: string, spaceId?: string) {
    const templates: BotTemplateListing[] = await rpc("bots/templates", undefined, cookie, spaceId);
    const template = templates.find((item) => item.id === COACH_TEMPLATE_ID)!;
    const { bot } = await rpc(
      "bots/createFromTemplate",
      { templateId: COACH_TEMPLATE_ID, version: template.version },
      cookie,
      spaceId,
    );
    return bot.id;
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
    outsideEmail = `coach-privacy-${randomUUID()}@rakazo.test`;
    outsideCookie = await signup(outsideEmail);
    botId = await createCoach(ownerCookie);

    const save = (entry: RpcInput<"coach/save">["entry"]) =>
      rpc("coach/save", { botId, id: randomUUID(), date, expectedRevision: 0, entry });
    const meal = await save({
      kind: "meal",
      name: `${marker} meal`,
      source: "manual",
      items: [{ name: "Oats", portion: "80 g", kcal: 300, protein: null, carbs: null, fat: null }],
    });
    const template = await rpc("coach/nutrition/saveTemplate", {
      botId,
      id: randomUUID(),
      date,
      sourceId: meal.id,
    });
    seeded.set("meal_template", template.id);
    const trip = await rpc("coach/nutrition/saveTrip", {
      botId,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      entry: {
        kind: "shopping_trip",
        store: `${marker} store`,
        source: "manual",
        items: [{ name: "Rice", quantity: 1, unit: "kg", price: null }],
      },
    });
    seeded.set("shopping_trip", trip.id);
    const cardio = await save({
      kind: "cardio",
      name: `${marker} run`,
      minutes: 28,
      kilometers: null,
      intervals: [],
      notes: "",
      route,
    });
    const saved = await rpc("coach/training/saveRoute", {
      botId,
      id: randomUUID(),
      cardioId: cardio.id,
      name: `${marker} route`,
    });
    seeded.set("route", saved.id);
    // Import preserves record IDs, so capture the original owner before making a copy.
    owner = await asSystem(handles.prisma).coachRecord.findFirstOrThrow({
      where: { recordId: saved.id },
      select: { userId: true, spaceId: true },
    });
    const run = await rpc("coach/training/planRun", {
      botId,
      id: randomUUID(),
      date,
      expectedRevision: 0,
      run: { name: `${marker} easy run`, minutes: 30, kilometers: 5, intervals: null, notes: "" },
    });
    seeded.set("run_session", run.id);
    const recovery = await save({
      kind: "recovery",
      energy: 4,
      soreness: null,
      stress: null,
      restingHeartRate: 55,
      notes: `${marker} recovery`,
    });
    seeded.set("recovery", recovery.id);
    const imported = await rpc("coach/health/import", {
      botId,
      source: "ios",
      date,
      readings: { steps: 8000, distanceMeters: 5200, activeKcal: 410 },
    });
    expect(imported.saved).toBe(3);
    for (const metric of ["steps", "distance", "active_energy"])
      seeded.set(metric, `${metric}:ios:${date}`);
  }, 60_000);

  afterAll(async () => {
    await handles?.stop();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it("stores every new Coach record kind encrypted, and keeps it from another person", async () => {
    const { userId, spaceId } = owner;
    const rows = await asSystem(handles.prisma).coachRecord.findMany({
      where: { userId, recordId: { in: [...seeded.values()] } },
      select: { id: true, kind: true },
    });
    expect(rows.map(({ kind }) => kind).sort()).toEqual([...seeded.keys()].sort());
    const db = createDb(process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL!);
    try {
      const stored = await asSystem(db.prisma).$queryRaw<{ kind: string; content: unknown }[]>`
        SELECT kind, content FROM coach_records WHERE id = ANY(${rows.map(({ id }) => id)})`;
      expect(stored).toHaveLength(rows.length);
      // A device record holds only numbers and a source, so a missing word proves nothing:
      // each row must be the sealed envelope alone, with no readable field beside it.
      for (const { kind, content } of stored) {
        expect(sealedOnly(content), kind).toBe(true);
        expect(JSON.stringify(content), kind).not.toContain(marker);
      }
      // The same check rejects a device record written as plain JSON.
      expect(sealedOnly({ kind: "steps", steps: 8000, source: "ios" })).toBe(false);
      // Quoted JSON keys and values cannot occur inside base64 ciphertext.
      for (const plain of ['"steps":', '"meters":', '"kcal":', '"source":', '"ios"'])
        expect(JSON.stringify(stored), plain).not.toContain(plain);
    } finally {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
    const outsider = await asSystem(handles.prisma).user.findFirstOrThrow({
      where: { email: outsideEmail },
      select: { id: true },
    });
    const crossOwner = await runAsTenant({ userId: outsider.id, spaceId }, () =>
      handles.prisma.coachRecord.findMany({ where: { recordId: { in: [...seeded.values()] } } }),
    );
    if (process.env.DATABASE_MIGRATION_URL !== process.env.DATABASE_URL)
      expect(crossOwner).toEqual([]);
    for (const kind of ["meal_template", "shopping_trip", "recovery"] as const)
      expect((await raw("coach/entries", { botId, kind }, outsideCookie)).status).toBe(404);
  });

  it("exports every new Coach record kind with the account", async () => {
    const identity = await app.request("/api/auth/confirm-identity", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie, origin },
      body: JSON.stringify({ password }),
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
    const restored = await asSystem(handles.prisma).coachRecord.findMany({
      where: { spaceId: spaces[0].id, recordId: { in: [...seeded.values()] } },
      select: { kind: true },
    });
    expect(restored.map(({ kind }) => kind).sort()).toEqual([...seeded.keys()].sort());
  });

  it("removes a deleted Space's Coach records and reminders, leaving other Spaces", async () => {
    const second = await rpc("spaces/create", { name: "Coach privacy second" });
    const secondBot = await createCoach(ownerCookie, second.id);
    const kept = await rpc(
      "coach/save",
      {
        botId: secondBot,
        id: randomUUID(),
        date,
        expectedRevision: 0,
        entry: { kind: "water", ml: 300, drink: "tea" },
      },
      ownerCookie,
      second.id,
    );
    const firstSpace = owner.spaceId;
    expect(
      (await rpc("coach/entries", { botId, kind: "water" })).entries.map(({ id }) => id),
    ).not.toContain(kept.id);
    const db = asSystem(handles.prisma);
    expect(await db.coachRecord.count({ where: { spaceId: second.id } })).toBe(1);
    await rpc("spaces/remove", { spaceId: second.id }, ownerCookie, firstSpace);
    expect(await db.coachRecord.count({ where: { spaceId: second.id } })).toBe(0);
    expect(await db.coachReminder.count({ where: { botId: secondBot } })).toBe(0);
    expect(
      await db.coachRecord.count({
        where: { spaceId: firstSpace, recordId: { in: [...seeded.values()] } },
      }),
    ).toBe(seeded.size);
  });

  it("keeps Today, history and export working beside a record kind from a newer release", async () => {
    const { userId, spaceId } = owner;
    await asSystem(handles.prisma).coachRecord.create({
      data: {
        userId,
        spaceId,
        recordId: randomUUID(),
        kind: "future_kind",
        date,
        content: { kind: "future_kind", note: `${marker} future` },
      },
    });
    const today = await rpc("coach/today", { botId, date });
    expect(today).toMatchObject({ steps: 8000 });
    const recoveries = await rpc("coach/entries", { botId, kind: "recovery" });
    expect(recoveries.entries.map(({ id }) => id)).toContain(seeded.get("recovery"));
    const { token } = await rpc("export/accountToken");
    const archive = await app.request(`/api/account/export?token=${token}`);
    expect(archive.status).toBe(200);
    expect((await archive.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });

  it("removes every Coach record and reminder with a deleted account", async () => {
    const { userId } = owner;
    const db = asSystem(handles.prisma);
    expect(await db.coachRecord.count({ where: { userId } })).toBeGreaterThan(seeded.size);
    const deleted = await app.request("/api/auth/delete-user", {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ownerCookie, origin },
      body: JSON.stringify({ password }),
    });
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    expect(await db.coachRecord.count({ where: { userId } })).toBe(0);
    expect(await db.coachReminder.count({ where: { userId } })).toBe(0);
  });
});
