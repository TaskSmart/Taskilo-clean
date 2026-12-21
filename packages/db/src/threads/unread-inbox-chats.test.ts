import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { currentDbContext, runAsTenant } from "../database/row-security.js";
import { countUnreadInboxChats } from "./unread-inbox-chats.js";

describe("unread inbox count boundary", () => {
  const membership = () => ({
    findUnique: vi
      .fn()
      .mockResolvedValue({ organizationId: "home-org", member: { role: "member" } }),
  });
  it("binds the viewer and selection in one system query and restores the tenant", async () => {
    const owner = { userId: "viewer'--", spaceId: "selection'--" };
    const query = vi.fn(async (_sql: TemplateStringsArray, ...values: unknown[]) => {
      expect(currentDbContext()).toEqual({
        kind: "system",
        reason: "count the member's own unread inbox chats",
      });
      expect(values).toContain(owner.userId);
      expect(values).toContain(owner.spaceId);
      expect(values).toContain("home-org");
      expect(_sql.join("")).not.toContain(owner.userId);
      return [{ count: 4 }];
    });
    const spaceMember = membership();
    const db = { spaceMember, $queryRaw: query } as unknown as PrismaClient;
    await runAsTenant(owner, async () => {
      expect(await countUnreadInboxChats(db, owner)).toBe(4);
      expect(currentDbContext()).toEqual({ kind: "tenant", ...owner });
    });
    expect(spaceMember.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { spaceId_userId: owner } }),
    );
    expect(query).toHaveBeenCalledOnce();
  });

  it("restores tenant scope after a failed count", async () => {
    const db = {
      spaceMember: membership(),
      $queryRaw: vi.fn().mockRejectedValue(new Error("offline")),
    } as unknown as PrismaClient;
    await runAsTenant({ userId: "viewer", spaceId: "selected" }, async () => {
      await expect(
        countUnreadInboxChats(db, { userId: "viewer", spaceId: "selected" }),
      ).rejects.toThrow("offline");
      expect(currentDbContext()).toEqual({ kind: "tenant", userId: "viewer", spaceId: "selected" });
    });
  });
});
