import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { createCoachModel } from "./coach-model.js";
import { createCoachMealEstimate } from "./meal-estimate.js";

const actor: Actor = {
  userId: "meal-owner",
  spaceId: "personal-space",
  email: "meal-owner@example.test",
  isDeploymentOwner: false,
};

function setup(version: string | undefined) {
  const answer = {
    name: "Test meal",
    items: [
      { name: "Test food", portion: "1 cup", kcal: 180, fat: null, carbs: null, protein: null },
    ],
  };
  const run = vi.fn(async function* (_request: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
    yield { type: "done", text: JSON.stringify(answer) };
  });
  const runtime: AgentRuntime = {
    describe: () => ({
      id: "offline-fixture",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { streaming: false, compaction: false, tools: false, scripted: false },
    }),
    run,
    abort: async () => {},
  };
  const estimate = createCoachMealEstimate(
    createCoachModel({
      runtime,
      prisma: {
        aiDataConsent: { findUnique: async () => (version ? { version } : null) },
      } as unknown as PrismaClient,
      resolveModel: async () => ({ provider: "fixture-provider", id: "meal-model" }),
      billingEnabled: false,
    }),
  );
  return { estimate, run, answer };
}

describe("Coach meal estimation", () => {
  it("keeps a meal description out of the model until the applicable consent is recorded", async () => {
    const { estimate, run } = setup(undefined);
    await expect(
      estimate(actor, { botId: "coach-id", description: "Private meal" }),
    ).rejects.toMatchObject({ kind: "FORBIDDEN" });
    expect(run).not.toHaveBeenCalled();
  });

  it("returns a structured draft with the submitted image and no chat history or tools", async () => {
    const { estimate, run, answer } = setup(AI_DISCLOSURE_VERSION);
    // The client has already created a JPEG; these markers exercise the server's image transport.
    const data = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
    await expect(
      estimate(actor, {
        botId: "coach-id",
        description: "Describe this meal",
        photo: data.toString("base64"),
      }),
    ).resolves.toEqual(answer);
    expect(run.mock.calls[0]?.[0]).toMatchObject({
      history: [],
      tools: [],
      currentTurnImages: [{ data, mimeType: "image/jpeg" }],
      currentRunRequiresImageInput: true,
    });
  });
});
