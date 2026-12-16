import type { PrismaClient } from "@rakazo/db";
import { requireMembership } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { actorFromMembership } from "./request-session.js";

const actor = {
  userId: "user-1",
  spaceId: "space-support",
  email: "owner@example.test",
  isDeploymentOwner: false,
};
const user = { id: actor.userId, email: actor.email };

function prisma(options: { membership: boolean; failure?: Error }) {
  return {
    spaceMember: {
      findFirst: vi.fn(async () => {
        if (options.failure) throw options.failure;
        return options.membership ? { spaceId: actor.spaceId } : null;
      }),
    },
    deploymentSettings: {
      findUnique: vi.fn(async () => {
        return { ownerUserId: null };
      }),
    },
  } as unknown as PrismaClient;
}

describe("actorFromMembership", () => {
  it("returns no actor when the user is not a member of the requested Space", async () => {
    await expect(
      actorFromMembership(requireMembership(prisma({ membership: false }), user, "space-other")),
    ).resolves.toBeNull();
  });

  it("returns the actor for a real membership with no stored deployment owner", async () => {
    const db = prisma({ membership: true });
    await expect(
      actorFromMembership(requireMembership(db, user, "space-support", undefined, user.email)),
    ).resolves.toEqual(actor);
    expect(db.deploymentSettings.findUnique).toHaveBeenCalledWith({
      where: { id: "default" },
      select: { ownerUserId: true },
    });
  });

  it("lets a membership query failure surface instead of looking signed out", async () => {
    const failure = new Error("database unavailable");
    await expect(
      actorFromMembership(
        requireMembership(
          prisma({
            membership: true,
            failure,
          }),
          user,
          "space-support",
        ),
      ),
    ).rejects.toBe(failure);
  });
  it("lets an owner lookup failure surface instead of looking signed out", async () => {
    const db = prisma({ membership: true });
    const failure = new Error("database unavailable");
    vi.mocked(db.deploymentSettings.findUnique).mockRejectedValue(failure);
    await expect(
      actorFromMembership(requireMembership(db, user, "space-support", undefined, user.email)),
    ).rejects.toBe(failure);
  });
});
