import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";

function fixture(
  owner: boolean,
  organizationId: string | null = null,
  adminDashboardAllowed = true,
) {
  const prisma = {
    member: {
      findFirst: vi.fn(async () => (organizationId ? { organizationId, role: "admin" } : null)),
    },
    auditEvent: { findMany: vi.fn(async () => []), findFirst: vi.fn() },
    securityEvent: { findMany: vi.fn(async () => []), findUnique: vi.fn() },
  };
  const actor: Actor = {
    userId: "user-1",
    spaceId: "space-1",
    email: "user@example.test",
    isDeploymentOwner: owner,
  };
  const client = createRouterClient(
    createRouter({ prisma, env: { userModelCredentialsEnabled: false } } as unknown as RouterDeps),
    {
      context: { actor, adminDashboardAllowed } as never,
    },
  );
  return { client, prisma };
}
describe("audit log authorization", () => {
  it("refuses deployment security reads before querying events", async () => {
    const { client, prisma } = fixture(false);
    await expect(client.security.events({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prisma.securityEvent.findMany).not.toHaveBeenCalled();
  });
  it("refuses even a deployment owner outside the admin dashboard", async () => {
    const { client, prisma } = fixture(true, null, false);
    await expect(client.security.events({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prisma.securityEvent.findMany).not.toHaveBeenCalled();
  });
  it("allows deployment owners to read security events from the admin dashboard", async () => {
    const { client, prisma } = fixture(true);
    expect(await client.security.events({ limit: 5 })).toEqual([]);
    expect(prisma.securityEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5 }),
    );
  });
  it("requires organization membership even for a deployment owner", async () => {
    const { client, prisma } = fixture(true);
    await expect(client.audit.events({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(prisma.auditEvent.findMany).not.toHaveBeenCalled();
  });
  it("derives organization membership on the server and intersects the Space filter", async () => {
    const { client, prisma } = fixture(false, "org-1");
    expect(await client.audit.events({ spaceId: "foreign-space", limit: 5 })).toEqual({
      events: [],
      nextCursor: null,
    });
    expect(prisma.member.findFirst).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        role: { not: "guest" },
        organization: { spaces: { some: { id: "space-1" } } },
      },
      select: { organizationId: true, role: true },
    });
    expect(prisma.auditEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", spaceId: "foreign-space" },
        take: 6,
      }),
    );
  });
});
