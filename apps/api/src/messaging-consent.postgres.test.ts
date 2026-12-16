import { randomUUID } from "node:crypto";
import { FakeSandboxProvider, MESSAGING_DM_OUTBOUND_CAP } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createMessagingInboundHandler } from "./messaging/messaging-inbound.js";

const databaseUrl = process.env.TASKILO_MESSAGING_TEST_DATABASE_URL;
if (
  databaseUrl &&
  (!["localhost", "127.0.0.1"].includes(new URL(databaseUrl).hostname) ||
    !new URL(databaseUrl).pathname.startsWith("/taskilo_"))
) {
  throw new Error("Messaging consent tests require a disposable local taskilo_* database");
}
const postgres = databaseUrl ? describe : describe.skip;

postgres("texted consent before held delivery (restricted PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  const users: string[] = [];
  const identities: string[] = [];
  const channels: string[] = [];
  beforeAll(() => {
    db = createDb(databaseUrl!, { encryptContent: false });
    prisma = asSystem(db.prisma, "messaging consent fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await prisma.messagingOutbound.deleteMany({ where: { identityId: { in: identities } } });
    await prisma.messagingChannel.deleteMany({ where: { id: { in: channels } } });
    await prisma.organization.deleteMany({ where: { id: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function setup() {
    const id = randomUUID();
    users.push(id);
    await prisma.user.create({
      data: { id, name: "Messaging test", email: `${id}@example.test`, emailVerified: true },
    });
    await prisma.organization.create({
      data: { id, name: "Messaging test", slug: id, createdAt: new Date() },
    });
    await prisma.space.create({
      data: { id, organizationId: id, name: "Messaging test", isDefault: true },
    });
    await prisma.member.create({
      data: { id, organizationId: id, userId: id, role: "owner", createdAt: new Date() },
    });
    const bot = await prisma.bot.create({
      data: { spaceId: id, userId: id, name: "Messaging test", color: "test-color" },
    });
    await prisma.thread.create({ data: { spaceId: id, userId: id, botId: bot.id } });
    const identity = await prisma.messagingIdentity.create({
      data: {
        userId: id,
        spaceId: id,
        botId: bot.id,
        provider: "sendblue",
        address: `fixture-${id}`,
        dmThreadId: `dm-${id}`,
        outboundSinceInbound: MESSAGING_DM_OUTBOUND_CAP,
      },
    });
    identities.push(identity.id);
    const channel = await prisma.messagingChannel.create({
      data: { provider: "sendblue", threadId: `channel-${id}` },
    });
    channels.push(channel.id);
    const membership = await prisma.messagingChannelMember.create({
      data: {
        channelId: channel.id,
        address: identity.address,
        identityId: identity.id,
        status: "invited",
      },
    });
    const prompt = await prisma.messagingOutbound.create({
      data: {
        idempotencyKey: `invite:${channel.id}:${identity.id}`,
        kind: "dm",
        identityId: identity.id,
        body: "Fixture invite",
        status: "pending",
        createdAt: new Date(Date.now() - 60_000),
      },
    });
    const sendUserMessage = vi.fn(async () => ({
      messageId: "fixture",
      taskId: "fixture-task",
      runId: null,
      seq: 0,
    }));
    const enqueue = vi.fn(async () => undefined);
    const deps = {
      prisma,
      events: { sendUserMessage, notify: vi.fn(async () => undefined) },
      jobs: {
        enqueue,
        enqueueIn: vi.fn(),
        cancelIn: vi.fn(),
        pendingUntil: vi.fn(),
        releaseFollowersIn: vi.fn(),
      },
      delivery: { recordIn: vi.fn(), send: vi.fn() },
      sandbox: new FakeSandboxProvider(),
      provision: vi.fn(),
      openSignup: false,
      signupPolicy: { signupsEnabled: undefined, signupAllowlist: undefined },
    };
    const event = {
      type: "message" as const,
      provider: "sendblue",
      handle: `reply-${id}`,
      threadId: identity.dmThreadId!,
      isDirect: true,
      from: identity.address,
      fromLabel: null,
      channelName: null,
      participants: [identity.address],
      content: "YES",
      mediaUrl: null,
    };
    const state = () =>
      prisma.messagingChannelMember.findUniqueOrThrow({ where: { id: membership.id } });
    return { deps, identity, prompt, event, state, sendUserMessage, enqueue };
  }

  it("persists the release reply across a new handler and allows a later fresh YES", async () => {
    const h = await setup();
    h.enqueue.mockImplementation(async () => {
      await prisma.messagingOutbound.update({
        where: { id: h.prompt.id },
        data: { status: "sent", providerHandle: "fixture-delivery" },
      });
    });
    h.sendUserMessage.mockRejectedValueOnce(new Error("synthetic interrupted inbound"));
    await expect(createMessagingInboundHandler(h.deps)(h.event)).rejects.toThrow(
      "synthetic interrupted inbound",
    );
    expect((await h.state()).status).toBe("invited");
    expect(
      await prisma.messagingIdentity.findUnique({ where: { id: h.identity.id } }),
    ).toMatchObject({ capReleaseHandle: h.event.handle, outboundSinceInbound: 0 });
    await createMessagingInboundHandler(h.deps)(h.event);
    expect((await h.state()).status).toBe("invited");
    await createMessagingInboundHandler(h.deps)({ ...h.event, handle: "fixture-new-reply" });
    expect((await h.state()).status).toBe("approved");
    expect(h.sendUserMessage).toHaveBeenCalledTimes(2);
  });

  it("refuses a row claimed as sent until it has a confirmed provider handle", async () => {
    const h = await setup();
    await prisma.messagingIdentity.update({
      where: { id: h.identity.id },
      data: { outboundSinceInbound: 0 },
    });
    await prisma.messagingOutbound.update({
      where: { id: h.prompt.id },
      data: { status: "sent", providerHandle: null },
    });
    await createMessagingInboundHandler(h.deps)(h.event);
    expect((await h.state()).status).toBe("invited");
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1);
  });
  it.each(["sending", "unknown"])(
    "does not accept owner consent for an unconfirmed %s send",
    async (status) => {
      const h = await setup();
      await prisma.messagingIdentity.update({
        where: { id: h.identity.id },
        data: { outboundSinceInbound: 0 },
      });
      await prisma.messagingOutbound.update({
        where: { id: h.prompt.id },
        data: {
          status,
          providerHandle: "fixture-unsettled-receipt",
        },
      });
      await createMessagingInboundHandler(h.deps)(h.event);
      expect((await h.state()).status).toBe("invited");
      await prisma.messagingOutbound.update({
        where: { id: h.prompt.id },
        data: { status: "sent" },
      });
      await createMessagingInboundHandler(h.deps)({
        ...h.event,
        handle: "fixture-confirmed-reply",
      });
      expect((await h.state()).status).toBe("approved");
    },
  );
});
