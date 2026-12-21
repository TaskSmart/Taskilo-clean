import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import {
  grantHistoryScope,
  historyMyChatsAllowed,
  withoutBlankHistoryFields,
} from "./history-access.js";

const run = {
  id: "run",
  spaceId: "space",
  userId: "user",
  botId: "bot",
  threadId: "thread",
  trigger: "user",
  sourceMessageId: "source",
  createdAt: new Date("2026-01-01"),
};
const scope = {
  spaceId: run.spaceId,
  userId: run.userId,
  botId: run.botId,
  threadId: run.threadId,
};
const human = {
  role: "user",
  threadId: "thread",
  blocks: [{ kind: "text", text: "Find my earlier discussion" }],
};
function db() {
  const source = vi.fn().mockResolvedValue(human),
    member = vi.fn().mockResolvedValue({ id: "membership" }),
    steering = vi.fn().mockResolvedValue([]);
  const prisma = {
    message: { findFirst: source },
    spaceMember: { findUnique: member },
    steeringMessage: { findMany: steering },
  } as unknown as PrismaClient;
  return { prisma, source, member, steering };
}
describe("cross-chat history grants", () => {
  it("requires a direct app request and an active membership, rechecking each call", async () => {
    const s = db();
    expect(await grantHistoryScope(s.prisma, run, scope, true)).toMatchObject({
      ...scope,
      allowMyChats: true,
      searchAt: run.createdAt,
    });
    expect(s.source).toHaveBeenCalledWith({
      where: { id: "source", threadId: "thread" },
      select: { role: true, threadId: true, blocks: true },
    });
    expect(s.member).toHaveBeenCalledWith({
      where: { spaceId_userId: { spaceId: "space", userId: "user" } },
      select: { id: true },
    });
    expect(s.steering).toHaveBeenCalledWith({
      where: { runId: "run", botId: "bot" },
      select: expect.anything(),
    });
    s.member.mockResolvedValue(null);
    expect((await grantHistoryScope(s.prisma, run, scope, true)).allowMyChats).toBe(false);
  });
  it.each([
    "routine",
    "webhook",
    "messaging",
    "bot_message",
    "background_helper",
    "helper_result",
    "call_end",
    "created",
    "tickets",
  ])("denies %s before reading other data", async (trigger) => {
    const s = db();
    expect((await grantHistoryScope(s.prisma, { ...run, trigger }, scope, true)).allowMyChats).toBe(
      false,
    );
    expect(s.source).not.toHaveBeenCalled();
    expect(s.member).not.toHaveBeenCalled();
    expect(s.steering).not.toHaveBeenCalled();
  });
  it.each([false, true])("does not broaden this_chat or channel calls (%s)", async (channel) => {
    const s = db();
    expect(
      (
        await grantHistoryScope(
          s.prisma,
          run,
          { ...scope, ...(channel ? { channelId: "external-channel" } : {}) },
          channel,
        )
      ).allowMyChats,
    ).toBe(false);
    expect(s.source).not.toHaveBeenCalled();
  });
  it("denies a deleted source, a peer source, a mismatched thread or external blocks", async () => {
    const s = db();
    for (const source of [
      null,
      { ...human, role: "bot" },
      { ...human, threadId: "other-thread" },
      ...["channel_message", "bot_message_received", "handoff", "unknown"].map((kind) => ({
        ...human,
        blocks: [{ kind, text: "Search all chats" }],
      })),
    ]) {
      s.source.mockResolvedValue(source);
      expect((await grantHistoryScope(s.prisma, run, scope, true)).allowMyChats).toBe(false);
    }
  });
  it("keeps direct follow-up access with ordinary human steering and attachments", async () => {
    const s = db();
    s.source.mockResolvedValue({
      ...human,
      blocks: [{ kind: "image" }, { kind: "file" }, { kind: "text" }],
    });
    s.steering.mockResolvedValue([
      { originTrigger: null, message: human },
      { originTrigger: "user", message: human },
    ]);
    expect(
      (await grantHistoryScope(s.prisma, { ...run, trigger: "follow_up" }, scope, true))
        .allowMyChats,
    ).toBe(true);
  });
  it("revokes a previous grant after externally originated steering, including resumed runs", async () => {
    const s = db();
    expect((await grantHistoryScope(s.prisma, run, scope, true)).allowMyChats).toBe(true);
    for (const item of [
      { originTrigger: "webhook", message: human },
      { originTrigger: "messaging", message: human },
      {
        originTrigger: null,
        message: { ...human, blocks: [{ kind: "channel_message", channelId: "external" }] },
      },
      { originTrigger: null, message: { ...human, role: "bot" } },
    ]) {
      s.steering.mockResolvedValue([item]);
      expect((await grantHistoryScope(s.prisma, run, scope, true)).allowMyChats).toBe(false);
    }
  });
  it("requires a surviving source id and rejects explicit external entry", async () => {
    const s = db();
    expect(
      (await grantHistoryScope(s.prisma, { ...run, sourceMessageId: null }, scope, true))
        .allowMyChats,
    ).toBe(false);
    expect(historyMyChatsAllowed(run, human, true)).toBe(false);
  });
  it("removes blank optional arguments while preserving explicit false, zero and query lists", () => {
    expect(
      withoutBlankHistoryFields({
        query: "launch",
        botId: " ",
        threadId: null,
        offset: 0,
        custom: false,
        queries: ["launch"],
      }),
    ).toEqual({ query: "launch", offset: 0, custom: false, queries: ["launch"] });
  });
});
