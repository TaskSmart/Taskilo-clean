import { screenLeaseId } from "@rakazo/core/node/screen-lease";
import { describe, expect, it, vi } from "vitest";
import { stopCancelledGroupRuns } from "./computers/computer-idle.js";

describe("cancelled group run teardown", () => {
  it("tears down each original run fence before releasing its leases, despite provider failures", async () => {
    const order: string[] = [];
    const expire = vi.fn(async () => {
      order.push("expire");
      return { count: 1 };
    });
    const cancel = vi.fn(async () => {
      order.push("cancel");
      throw new Error("queue unavailable");
    });
    // biome-ignore lint/correctness/useYield: the provider fails before emitting an event.
    const execute = vi.fn(async function* () {
      order.push("execute");
      throw new Error("provider unavailable");
    });
    const releaseScreen = vi.fn(async () => {
      order.push("screen");
      throw new Error("provider unavailable");
    });
    const computer = {
      id: "computer",
      homeKey: "team-home",
      kind: "fake",
      providerRef: "provider-ref",
      botId: "removed-bot",
      runId: "cancelled-run",
      fence: 17,
    };
    await stopCancelledGroupRuns(
      {
        prisma: {
          computerExecutionLease: { updateMany: expire },
        } as never,
        jobs: { cancel },
        sandbox: { execute, releaseScreen } as never,
      },
      { userId: "owner", spaceId: "space" },
      { cancelledRunIds: [computer.runId], computers: [computer] },
    );
    expect(order).toEqual(["cancel", "execute", "screen", "expire"]);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ providerRef: "provider-ref" }),
      expect.objectContaining({ argv: expect.arrayContaining([computer.id, computer.runId]) }),
      expect.objectContaining({
        userId: "owner",
        spaceId: "space",
        botId: computer.botId,
        runId: computer.runId,
        screenLeaseId: screenLeaseId(computer.runId, 17),
        cancelRunWork: true,
      }),
    );
    expect(releaseScreen).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ screenLeaseId: screenLeaseId(computer.runId, 17) }),
    );
    expect(expire).toHaveBeenCalledWith({
      where: { runId: { in: [computer.runId] } },
      data: { expiresAt: new Date(0) },
    });
  });
});
