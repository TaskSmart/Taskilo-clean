import type { CoachPayload, CoachSummaryView } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import { privateCoachAnswer } from "./coach-answer.js";
import { SHOW_COACH_SUMMARY } from "./coach-summary.tool-definition.js";

const date = "2026-12-20";
const model = { provider: "local", baseUrl: "http://localhost:1234" };
const run = {
  userId: "owner",
  spaceId: "private",
  botId: "coach",
  threadId: "chat",
  trigger: "user",
  sourceMessageId: "question",
};

function chat(...records: CoachPayload[]) {
  const rows = records.map((content, i) => ({
    content,
    kind: content.kind,
    id: String(i),
    recordId: String(i),
    date,
    revision: 1,
  }));
  const findMany = vi.fn(async () => rows);
  const consent = vi.fn(async (): Promise<object | null> => ({}));
  const owned = vi.fn(async (): Promise<object | null> => ({}));
  const ctx = {
    run,
    thread: { id: run.threadId, userId: run.userId, botId: run.botId },
    deps: {
      prisma: {
        coachRecord: { findMany },
        aiDataConsent: { findFirst: consent },
        agentImport: { findFirst: owned },
        space: { findFirst: async () => ({}) },
        message: {
          findUnique: async () => ({
            id: run.sourceMessageId,
            role: "user",
            threadId: run.threadId,
            authorUserId: run.userId,
            blocks: [{ kind: "text", text: "Check my records" }],
          }),
        },
      },
    },
    source: {},
    trust: { receivedOutsideMessage: async () => false },
    tools: { builtins: [{ name: SHOW_COACH_SUMMARY }] },
  } as unknown as RunContext;
  return {
    findMany,
    consent,
    owned,
    ask: (view: CoachSummaryView) => privateCoachAnswer(ctx, { view, date }, model),
  };
}

describe("private Coach model answers", () => {
  it("returns saved foods with totals, without record identifiers", async () => {
    const { ask } = chat({
      kind: "meal",
      name: "Lunch",
      source: "manual",
      items: [
        { name: "Lentils", portion: "1 cup", kcal: 230, protein: null, carbs: null, fat: null },
      ],
    });
    const result = await ask("nutrition");
    expect(result).toMatchObject({
      kcal: 230,
      totalMeals: 1,
      meals: [{ title: "Lunch", foods: expect.stringContaining("Lentils") }],
    });
    if (result && "meals" in result) expect(result.meals[0]).not.toHaveProperty("id");
  });

  it("queries only the owner's water for that day and returns volume", async () => {
    const { ask, findMany } = chat({ kind: "water", ml: 300 }, { kind: "water", ml: 450 });
    expect(await ask("hydration")).toEqual({
      view: "hydration",
      date,
      incomplete: false,
      waterMl: 750,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: run.userId,
          spaceId: run.spaceId,
          date: { in: [date] },
          kind: { in: ["water"] },
        },
      }),
    );
  });

  it("distinguishes no reading from a recorded zero", async () => {
    expect(await chat().ask("steps")).toMatchObject({ steps: null });
    expect(await chat({ kind: "steps", steps: 0, source: "ios" }).ask("steps")).toMatchObject({
      steps: 0,
    });
  });

  it("reports completed sessions and only finished sets", async () => {
    const set = { exerciseId: "press", exerciseName: "Bench press", reps: 8, kg: null, done: true };
    const workout = {
      kind: "workout" as const,
      name: "Push",
      minutes: 20,
      sets: [set, { ...set, done: false }],
    };
    const { ask } = chat({ ...workout, status: "complete" }, { ...workout, status: "in_progress" });
    expect(await ask("workouts")).toMatchObject({
      completedWorkouts: 1,
      totalSessions: 1,
      sessions: [{ name: "Push", completedSets: 1, exercises: ["Bench press"] }],
    });
  });

  it("uses the seven days ending on the requested date", async () => {
    const { ask, findMany } = chat({
      kind: "cardio",
      name: "Run",
      kilometers: 3,
      minutes: 20,
      intervals: [],
      notes: "",
    });
    expect(await ask("training")).toMatchObject({ cardioMinutes: 20 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: {
            in: [
              date,
              "2026-12-19",
              "2026-12-18",
              "2026-12-17",
              "2026-12-16",
              "2026-12-15",
              "2026-12-14",
            ],
          },
        }),
      }),
    );
  });

  it("refuses an ordinary bot even if it knows the tool name", async () => {
    const { ask, owned, findMany } = chat();
    owned.mockResolvedValue(null);
    expect(await ask("health")).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("refuses a model without current consent", async () => {
    const { ask, consent, findMany } = chat();
    consent.mockResolvedValue(null);
    expect(await ask("nutrition")).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("leaves maps on the device", async () => {
    const { ask, findMany } = chat();
    expect(await ask("map")).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });
});
