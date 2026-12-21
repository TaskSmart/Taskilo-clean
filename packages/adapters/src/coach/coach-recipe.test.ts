import { describe, expect, it, vi } from "vitest";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ToolCall } from "../runs/tools/run-tool-gate.js";
import { proposeCoachLog } from "./coach-log.js";
import { PROPOSE_COACH_WATER } from "./coach-log.tool-definition.js";
import { proposeCoachRecipe } from "./coach-recipe.js";
import { PROPOSE_COACH_MENU, PROPOSE_COACH_RECIPE } from "./coach-recipe.tool-definition.js";

vi.mock("./coach-chat.js", () => ({ canShowCoachCard: async () => true }));

const recipe = {
  name: "Lentil soup",
  servings: 4,
  instructions: "Simmer for 30 minutes.",
  items: [{ name: "Lentils", portion: "300 g", kcal: 1050, protein: null, carbs: null, fat: null }],
};

function context(segments: unknown[] = []) {
  return {
    secrets: ["fake-protected-value"],
    state: { reply: { messageSegments: segments } },
  } as unknown as RunContext;
}

const call = (name: string, args: Record<string, unknown>) =>
  ({ name, args, finish: async (result: unknown) => result }) as unknown as ToolCall;

it("drafts water separately from food and rejects an invalid drink volume", async () => {
  const meal = { kind: "coach_log", id: "meal", proposal: { kind: "meal" } };
  const ctx = context([meal]);
  expect(await proposeCoachLog(ctx, call(PROPOSE_COACH_WATER, { ml: 5001 }))).toMatchObject({
    error: expect.any(String),
  });
  await proposeCoachLog(ctx, call(PROPOSE_COACH_WATER, { ml: 750 }));
  expect(ctx.state.reply.messageSegments).toEqual([
    meal,
    { kind: "coach_log", id: expect.any(String), proposal: { kind: "water", ml: 750 } },
  ]);
});

describe("proposeCoachRecipe", () => {
  it("adds one recipe card and one menu card beside a meal card", async () => {
    const meal = { kind: "coach_log", id: "meal", proposal: { kind: "meal" } };
    const ctx = context([meal]);
    const menu = { name: "Week", meals: [{ date: "2026-12-14", recipe, servings: 2 }] };

    await proposeCoachRecipe(ctx, call(PROPOSE_COACH_RECIPE, recipe));
    await proposeCoachRecipe(ctx, call(PROPOSE_COACH_RECIPE, { ...recipe, name: "Other" }));
    await proposeCoachRecipe(ctx, call(PROPOSE_COACH_MENU, menu));

    expect(ctx.state.reply.messageSegments).toEqual([
      meal,
      { kind: "coach_log", id: expect.any(String), proposal: { ...recipe, kind: "recipe" } },
      { kind: "coach_log", id: expect.any(String), proposal: { ...menu, kind: "menu" } },
    ]);
  });

  it("shows no card for a menu without meals or a draft holding a protected value", async () => {
    const ctx = context();
    expect(
      await proposeCoachRecipe(ctx, call(PROPOSE_COACH_MENU, { name: "Week", meals: [] })),
    ).toMatchObject({ error: expect.any(String) });
    expect(
      await proposeCoachRecipe(
        ctx,
        call(PROPOSE_COACH_RECIPE, { ...recipe, instructions: "fake-protected-value" }),
      ),
    ).toMatchObject({ error: expect.any(String) });
    expect(ctx.state.reply.messageSegments).toEqual([]);
  });
});
