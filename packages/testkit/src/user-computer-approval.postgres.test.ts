import { randomBytes, randomUUID } from "node:crypto";
import { UserDevices } from "@rakazo/adapters";
import { buildApprovalAskBlock } from "@rakazo/adapters/approval-ask";
import {
  userComputerGate,
  userComputerRunHasUncertainResult,
} from "@rakazo/adapters/user-computer-consent";
import {
  answerRunInput,
  asSystem,
  bootstrapUserSpace,
  createDb,
  createRepos,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  LocalKeyProvider,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TASKILO_DEVICES_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_devices_"))
)
  throw new Error("Requires a disposable local taskilo_devices_ database");
describe.skipIf(!url)(
  "explicit paired-computer Space approvals under restricted PostgreSQL",
  () => {
    let db: ReturnType<typeof createDb>, p: ReturnType<typeof createDb>["prisma"];
    const users: string[] = [],
      organizations: string[] = [];
    beforeAll(async () => {
      db = createDb(url!, {
        encryptContent: true,
        keyProvider: new LocalKeyProvider([{ id: "computer-approval-test", key: randomBytes(32) }]),
      });
      p = asSystem(db.prisma, "computer approval fixture");
      expect(await describeRowSecurity(db.prisma)).toMatchObject({ enforced: true });
    });
    afterAll(async () => {
      if (!db) return;
      try {
        await p.organization.deleteMany({ where: { id: { in: organizations } } });
        await p.user.deleteMany({ where: { id: { in: users } } });
      } finally {
        await db.prisma.$disconnect();
        await db.pool.end();
      }
      expect(drainUnscopedDatabaseAccess()).toEqual([]);
    });
    async function fixture(
      kind = "user_computer_shell",
      request: Record<string, string> = { command: "printf fixture" },
    ) {
      const userId = randomUUID();
      users.push(userId);
      await p.user.create({
        data: { id: userId, name: "Fixture owner", email: `${userId}@example.test` },
      });
      const { spaceId } = await bootstrapUserSpace(p, { id: userId });
      organizations.push(
        (await p.space.findUniqueOrThrow({ where: { id: spaceId } })).organizationId,
      );
      const actor = { spaceId, userId, email: `${userId}@example.test`, isDeploymentOwner: false };
      const bot = await runAsTenant(actor, () =>
        createRepos(db.prisma).createBot(actor, {
          name: "Fixture",
          title: "",
          description: "",
          instructions: "",
          notifyOnFinish: false,
        }),
      );
      const scope = { spaceId, userId, botId: bot.id, threadId: bot.threadId };
      const task = await p.task.create({
        data: { ...scope, prompt: "Use my computer", status: "queued" },
      });
      const run = await p.run.create({
        data: { ...scope, taskId: task.id, status: "waiting_input", trigger: "user" },
      });
      const effect = await p.externalEffect.create({
        data: {
          spaceId,
          runId: run.id,
          kind,
          request,
          status: "intended",
          idempotencyKey: randomUUID(),
        },
      });
      const message = await p.message.create({
        data: {
          threadId: bot.threadId,
          botId: bot.id,
          runId: run.id,
          role: "bot",
          seq: 1,
          blocks: [buildApprovalAskBlock(effect.id, kind, request, [])],
        },
      });
      const registry = new UserDevices({ prisma: db.prisma, forwardSecret: "f".repeat(64) });
      const sessionId = randomUUID();
      await p.session.create({
        data: { id: sessionId, userId, token: randomUUID(), expiresAt: new Date("2030-01-01") },
      });
      const pair = async () => {
        const device = await p.userDevice.create({
          data: {
            userId,
            sessionId,
            name: "Fixture Mac",
            platform: "darwin",
            tokenHash: randomUUID(),
          },
        });
        return { deviceId: device.id };
      };
      const unpair = (deviceId: string) =>
        p.userDevice.update({
          where: { id: deviceId },
          data: { revokedAt: new Date(), revokedBy: "owner" },
        });
      const pairing = await pair();
      // Deterministic synthetic dates avoid relying on wall-clock precision at the reset boundary.
      await p.userDevice.update({
        where: { id: pairing.deviceId },
        data: { createdAt: new Date("2026-01-01") },
      });
      await p.externalEffect.update({
        where: { id: effect.id },
        data: { createdAt: new Date("2026-02-01") },
      });
      return {
        ...scope,
        runId: run.id,
        effectId: effect.id,
        messageId: message.id,
        registry,
        pairing,
        pair,
        unpair,
        answer: (answer: string, answeredByUserId: string = userId) =>
          runAsTenant(actor, () =>
            answerRunInput(db.prisma, {
              spaceId,
              threadId: bot.threadId,
              runId: run.id,
              messageId: message.id,
              answeredByUserId,
              answer,
            }),
          ),
        gate: async (name = kind, args: Record<string, unknown> = request, changes = {}) =>
          runAsTenant(actor, async () =>
            userComputerGate({
              prisma: db.prisma,
              pairedSince: await registry.pairedSince(userId),
              spaceId,
              userId,
              blocked: false,
              name,
              args,
              ...changes,
            }),
          ),
      };
    }
    it.each(["allow", "always", "deny"])(
      "records %s without creating account or generic Space rules",
      async (answer) => {
        const f = await fixture();
        expect(await f.answer(answer)).toBe(true);
        expect(
          await p.externalEffect.findUniqueOrThrow({ where: { id: f.effectId } }),
        ).toMatchObject({
          status: answer === "deny" ? "denied" : "approved",
          userComputerAllowance: answer === "always",
        });
        expect(await p.userActionApprovalRule.count({ where: { userId: f.userId } })).toBe(0);
        expect(await p.actionApprovalRule.count({ where: { spaceId: f.spaceId } })).toBe(0);
        expect(await f.gate()).toBe(answer === "always" ? "allow" : "ask");
      },
    );
    it.each(["allow", "always", "deny"])(
      "refuses another member's %s without queuing or granting",
      async (answer) => {
        const f = await fixture();
        expect(await f.answer(answer, "another-member")).toBe(false);
        expect(
          await p.externalEffect.findUniqueOrThrow({ where: { id: f.effectId } }),
        ).toMatchObject({ status: "intended", userComputerAllowance: false });
        expect(await p.run.findUniqueOrThrow({ where: { id: f.runId } })).toMatchObject({
          status: "waiting_input",
        });
      },
    );
    it("shares screen permission only for the approved app and keeps shell separate", async () => {
      const f = await fixture("user_computer_observe", { app: "com.apple.Safari" });
      expect(await f.answer("always")).toBe(true);
      expect(await f.gate("user_computer_act", { app: "com.apple.Safari" })).toBe("allow");
      expect(await f.gate("user_computer_act", { app: "com.apple.TextEdit" })).toBe("ask");
      expect(await f.gate("user_computer_shell", { command: "printf fixture" })).toBe("ask");
      expect(await f.gate(undefined, undefined, { spaceId: "another-space" })).toBe("ask");
      expect(await f.gate(undefined, undefined, { userId: "another-owner" })).toBe("ask");
      expect(await f.gate(undefined, undefined, { blocked: true })).toBe("deny");
    });
    it("resets the allowance after all pairings are removed, including equal timestamps", async () => {
      const f = await fixture();
      await f.answer("always");
      expect(await f.gate()).toBe("allow");
      await f.unpair(f.pairing.deviceId);
      expect(await f.gate()).toBe("ask");
      const replacement = await f.pair();
      expect(await f.gate()).toBe("ask");
      await p.userDevice.update({
        where: { id: replacement.deviceId },
        data: { createdAt: new Date("2026-02-01") },
      });
      expect(await f.gate()).toBe("ask");
    });
    it("retains the allowance while another original pairing remains", async () => {
      const f = await fixture();
      const other = await f.pair();
      await p.userDevice.update({
        where: { id: other.deviceId },
        data: { createdAt: new Date("2026-01-02") },
      });
      await f.answer("always");
      await f.unpair(f.pairing.deviceId);
      expect(await f.gate()).toBe("allow");
    });
    it("does not turn a malformed screen approval into a permission", async () => {
      const f = await fixture("user_computer_observe", { app: "Safari" });
      expect(await f.answer("always")).toBe(false);
      expect(await f.gate()).toBe("deny");
    });
    it("detects encrypted unfinished results without mistaking a terminal result", async () => {
      const f = await fixture();
      const check = () => userComputerRunHasUncertainResult(p, f.runId);
      await p.externalEffect.update({
        where: { id: f.effectId },
        data: { status: "completed", result: { running: true, stdout: "private output" } },
      });
      expect(await check()).toBe(true);
      await p.externalEffect.update({
        where: { id: f.effectId },
        data: { result: { running: false, code: 0 } },
      });
      expect(await check()).toBe(false);
      await p.externalEffect.update({ where: { id: f.effectId }, data: { status: "uncertain" } });
      expect(await check()).toBe(true);
    });
  },
);
