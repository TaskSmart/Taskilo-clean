import type * as Adapters from "@rakazo/adapters";
import { ComputerRecoveryRequiredError } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { appHandler, handle } from "./router-test-support.js";

vi.mock("@rakazo/adapters", async (original) => {
  const actual = await original<typeof Adapters>();
  return {
    ...actual,
    acquireComputerExecutionLease: vi.fn(async () => null),
    releaseComputerExecutionLease: vi.fn(async () => undefined),
    provisionComputer: vi.fn(async () => {
      throw new actual.ComputerRecoveryRequiredError();
    }),
  };
});
describe("quarantined computer boot", () => {
  it("returns recovery instructions over RPC", async () => {
    const bot = {
      id: "bot-1",
      userId: "user-1",
      spaceId: "space-1",
      computer: { id: "computer-1", state: "quarantined", kind: "fake", scope: "dedicated" },
    };
    const deps = {
      prisma: { bot: { findFirst: vi.fn(async () => bot) } },
    } as unknown as RouterDeps;
    const actor: Actor = {
      userId: "user-1",
      spaceId: "space-1",
      email: "user@example.test",
      isDeploymentOwner: false,
    };
    const response = await handle(
      appHandler(deps),
      new Request("https://api.example.test/rpc/computer/boot", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { botId: "bot-1" } }),
      }),
      { prefix: "/rpc", context: { actor } },
    );
    expect(response.status).toBe(409);
    expect((await response.json()).json).toMatchObject({
      code: "CONFLICT",
      message: new ComputerRecoveryRequiredError().message,
    });
  });
});
