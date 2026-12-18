import type { NotificationMessage } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { countUnreadInboxChats } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { withInboxBadge } from "./notification-badge.js";

vi.mock("@rakazo/db", () => ({ countUnreadInboxChats: vi.fn() }));
vi.mock("@rakazo/logging", () => ({ getLogger: () => ({ error: vi.fn() }) }));

const owner = { userId: "viewer", spaceId: "selected" };
const message: NotificationMessage = {
  kind: "help",
  title: "Review",
  body: "Ready",
  botId: "bot",
  threadId: "thread",
  groupId: "group",
};
const prisma = {} as PrismaClient;
describe("notification badge", () => {
  it.each([0, 4])("passes an available count (%s) without changing the route", async (badge) => {
    vi.mocked(countUnreadInboxChats).mockResolvedValueOnce(badge);
    expect(await withInboxBadge(prisma, owner, message)).toEqual({ ...message, badge });
    expect(countUnreadInboxChats).toHaveBeenLastCalledWith(prisma, owner);
  });
  it("retains delivery without a badge when counting fails", async () => {
    vi.mocked(countUnreadInboxChats).mockRejectedValueOnce(new Error("offline"));
    expect(await withInboxBadge(prisma, owner, message)).toBe(message);
  });
});
