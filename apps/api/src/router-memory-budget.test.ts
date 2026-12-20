import { RPCHandler } from "@orpc/server/fetch";
import { visibleCoachFilter } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

function setup(allowed = true) {
  const findFirst = vi.fn().mockResolvedValue(allowed ? { id: "bot-1" } : null);
  const read = vi.fn().mockImplementation(async ({ scope }) => ({
    documents:
      scope === "bot"
        ? [{ id: "note", path: "MEMORY.md", content: "🙂".repeat(10_000), revision: 3 }]
        : [],
  }));
  const handler = new RPCHandler(
    createRouter({
      prisma: { bot: { findFirst } },
      memory: { read },
      env: {},
    } as unknown as RouterDeps),
  );
  async function call() {
    const result = (
      await handler.handle(
        new Request("http://127.0.0.1/rpc/memory/budget", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { botId: "bot-1" } }),
        }),
        {
          prefix: "/rpc",
          context: {
            actor: {
              userId: "user-1",
              spaceId: "space-1",
              email: "user@example.test",
              isDeploymentOwner: false,
            },
          },
        },
      )
    ).response;
    if (!result) throw new Error("RPC route did not match");
    return result;
  }
  return { call, read, findFirst };
}
describe("memory prompt coverage", () => {
  it("uses the runtime's byte plan after authorizing the bot and preserves actor scope", async () => {
    const f = setup();
    const response = await f.call();
    expect(response.status).toBe(200);
    const { json: plan } = await response.json();
    expect(plan.usedBytes).toBeLessThanOrEqual(plan.limitBytes);
    expect(plan.documents[0]).toEqual(
      expect.objectContaining({ totalBytes: 40_000, truncated: true }),
    );
    expect(plan.documents[0].includedBytes).toBeLessThan(40_000);
    expect(f.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "bot-1",
          spaceId: "space-1",
          archivedAt: null,
          ...visibleCoachFilter("user-1"),
        },
      }),
    );
    expect(f.read).toHaveBeenCalledWith(
      { scope: "bot", botId: "bot-1" },
      expect.objectContaining({ userId: "user-1", spaceId: "space-1", botId: "bot-1" }),
    );
    expect(f.read).toHaveBeenCalledWith(
      { scope: "user" },
      expect.objectContaining({ userId: "user-1", spaceId: "space-1" }),
    );
  });
  it("does not load notes for a bot outside the actor's Space", async () => {
    const f = setup(false);
    expect((await f.call()).status).not.toBe(200);
    expect(f.read).not.toHaveBeenCalled();
  });
});
