import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { appHandler } from "./router-test-support.js";

const actor: Actor = {
  userId: "user-1",
  spaceId: "space-1",
  email: "user@example.test",
  isDeploymentOwner: false,
};
function fixture(count: number) {
  const remove = vi.fn(async () => ({ count })),
    cancel = vi.fn(async () => undefined);
  const handler = appHandler({
    prisma: {
      routine: {
        findFirst: vi.fn(async () => ({
          id: "routine-1",
          spaceId: actor.spaceId,
          userId: actor.userId,
          botId: "bot-1",
          handler: null,
          name: "Morning",
        })),
        deleteMany: remove,
      },
      thread: { findFirst: vi.fn(async () => null) },
    },
    jobs: { cancel },
    env: {},
  } as unknown as RouterDeps);
  return {
    remove,
    cancel,
    call: async () => {
      const result = await handler.handle(
        new Request("http://127.0.0.1/rpc/routines/remove", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: { routineId: "routine-1" } }),
        }),
        { prefix: "/rpc", context: { actor } as never },
      );
      if (!result.matched) throw new Error("Routine route did not match");
      return result;
    },
  };
}
describe("routine deletion ownership", () => {
  it("includes the actor and active parent in the deleting statement", async () => {
    const f = fixture(1);
    expect((await f.call()).response.status).toBe(200);
    expect(f.remove).toHaveBeenCalledWith({
      where: {
        id: "routine-1",
        spaceId: "space-1",
        userId: "user-1",
        botId: "bot-1",
        handler: null,
        bot: { archivedAt: null },
      },
    });
    expect(f.cancel).toHaveBeenCalledWith("routine:routine-1");
  });
  it("reports a committed deletion even when stale-wakeup cancellation fails", async () => {
    const f = fixture(1);
    f.cancel.mockRejectedValue(new Error("queue unavailable"));
    expect((await f.call()).response.status).toBe(200);
  });
  it("does not cancel a routine that changed ownership, was archived or disappeared before deletion", async () => {
    const f = fixture(0);
    expect((await f.call()).response.status).toBe(404);
    expect(f.cancel).not.toHaveBeenCalled();
  });
  it("does not cancel a still-active routine when the database write fails", async () => {
    const f = fixture(1);
    f.remove.mockRejectedValue(new Error("database unavailable"));
    expect((await f.call()).response.status).toBe(500);
    expect(f.cancel).not.toHaveBeenCalled();
  });
});
