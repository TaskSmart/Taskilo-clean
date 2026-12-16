import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UserDeviceEmulator } from "@rakazo/adapters";

import type { createApp } from "@rakazo/api/app";
import {
  answerRunInput,
  asSystem,
  bootstrapUserSpace,
  createRepos,
  drainUnscopedDatabaseAccess,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PluginMarketplaceFixture } from "./plugin-marketplace-fixture.js";

const url = process.env.TASKILO_DEVICES_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_devices_"))
)
  throw new Error("Requires a disposable local taskilo_devices_ database");
describe.skipIf(!url)("owner computer tools through the real executor", () => {
  const devices = new UserDeviceEmulator();
  let handles: Awaited<ReturnType<typeof createApp>>,
    p: Awaited<ReturnType<typeof createApp>>["prisma"];
  const users: string[] = [],
    organizations: string[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), "taskilo-owner-computer-fixture-"));
  beforeAll(async () => {
    vi.stubEnv("CONTENT_ENCRYPTION", "on");
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const fixture = new PluginMarketplaceFixture(async () => {
      throw new Error("Live network disabled");
    });
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: url!,
      userDevices: devices,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      pluginRepoFetcher: fixture.repo,
      pluginMarketplaceRead: fixture.index,
    });
    p = asSystem(handles.prisma, "owner computer executor fixture");
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    try {
      if (p) {
        await p.organization.deleteMany({ where: { id: { in: organizations } } });
        await p.user.deleteMany({ where: { id: { in: users } } });
      }
    } finally {
      await handles?.stop();
      vi.unstubAllEnvs();
      rmSync(dataDir, { recursive: true, force: true });
    }
    expect(drainUnscopedDatabaseAccess()).toEqual([]);
  });
  async function seed(mode = "always", trigger = "user", sourceRole = "user") {
    const userId = randomUUID();
    users.push(userId);
    await p.user.create({ data: { id: userId, name: "Fixture", email: `${userId}@example.test` } });
    const { spaceId } = await bootstrapUserSpace(p, { id: userId });
    organizations.push(
      (await p.space.findUniqueOrThrow({ where: { id: spaceId } })).organizationId,
    );
    const actor = { spaceId, userId, email: `${userId}@example.test`, isDeploymentOwner: false };
    const bot = await runAsTenant(actor, () =>
      createRepos(handles.prisma).createBot(actor, {
        name: "Fixture",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: false,
      }),
    );
    const scope = { spaceId, userId, botId: bot.id, threadId: bot.threadId };
    const source = await p.message.create({
      data: {
        threadId: bot.threadId,
        seq: 100,
        role: sourceRole,
        blocks: [{ kind: "text", text: "Use my Mac" }],
      },
    });
    await p.thread.update({ where: { id: bot.threadId }, data: { nextMessageSeq: 101 } });
    const task = await p.task.create({
      data: { ...scope, prompt: "Use my Mac", status: "queued" },
    });
    const run = await p.run.create({
      data: { ...scope, taskId: task.id, status: "queued", trigger, sourceMessageId: source.id },
    });
    const pairing = (await devices.connected(userId))!;
    await p.userActionAutoReviewPreference.create({
      data: { userId, enabled: mode === "auto", skipApprovals: mode === "never" },
    });
    // This generic account rule must never become native-computer consent.
    await p.userActionApprovalRule.create({
      data: {
        userId,
        effect: "always_allow",
        matchKind: "tool",
        matchValue: "user_computer_shell",
      },
    });
    const route = {
      userId,
      deviceId: pairing.deviceId,
      connectionId: "fixture-connection",
      address: "http://127.0.0.1:8080",
      name: "Fixture Mac",
      platform: "darwin",
    };
    vi.spyOn(devices, "connected").mockImplementation(async (owner) =>
      owner === userId ? route : null,
    );
    const request = vi.spyOn(devices, "request").mockImplementation((_route, body) =>
      (async function* () {
        if (body.method === "provision") yield { ready: true };
        else if (body.method === "environment")
          yield { platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" };
        else if (body.method === "execute") {
          yield { type: "stdout", data: "fixture output" };
          yield { type: "exit", code: 0 };
        }
      })(),
    );
    let calls = 0;
    const offered: string[][] = [];
    vi.spyOn(handles.runtime, "run").mockImplementation(async function* (input) {
      offered.push(input.tools?.map((tool) => tool.name) ?? []);
      yield {
        type: "tool",
        name: "user_computer_shell",
        args: { command: calls++ ? "unapproved replacement" : "printf approved" },
        executionId: "owner-shell-fixture",
      };
      yield { type: "done", text: "Done" };
    });
    return { ...scope, runId: run.id, request, offered, route, actor };
  }
  it.each(["always", "never", "auto"])(
    "asks before dispatch in %s mode despite an allow rule",
    async (mode) => {
      const f = await seed(mode);
      await handles.executor.continueRun(f.runId, "owner-computer-fixture");
      expect(f.offered[0]).toContain("user_computer_shell");
      expect(f.request).not.toHaveBeenCalled();
      expect(await p.run.findUniqueOrThrow({ where: { id: f.runId } })).toMatchObject({
        status: "waiting_input",
      });
      const card = await p.message.findFirstOrThrow({
        where: { runId: f.runId, role: "bot" },
        orderBy: { seq: "desc" },
      });
      expect(JSON.stringify(card.blocks)).toContain("Allow in this space");
      expect(
        await runAsTenant(f, () =>
          answerRunInput(handles.prisma, {
            ...f,
            messageId: card.id,
            answeredByUserId: f.userId,
            answer: "allow",
          }),
        ),
      ).toBe(true);
      await handles.executor.continueRun(f.runId, "owner-computer-fixture");
      expect(await p.run.findUniqueOrThrow({ where: { id: f.runId } })).toMatchObject({
        status: "completed",
      });
      const commands = f.request.mock.calls.filter(([, body]) => body.method === "execute");
      expect(commands).toHaveLength(1);
      expect(commands[0]![1]).toMatchObject({
        command: { argv: ["/bin/zsh", "-lc", "printf approved"] },
      });
      expect(
        f.request.mock.calls.every(
          ([owner, , , device]) => owner === f.userId && device === f.route.deviceId,
        ),
      ).toBe(true);
      expect(
        await p.externalEffect.findFirstOrThrow({
          where: { runId: f.runId, kind: "user_computer_shell" },
        }),
      ).toMatchObject({ status: "completed", userComputerAllowance: false });
      await handles.executor.continueRun(f.runId, "owner-computer-replay");
      expect(f.request.mock.calls.filter(([, body]) => body.method === "execute")).toHaveLength(1);
    },
  );
  it.each([
    ["routine", "user"],
    ["webhook", "user"],
    ["follow_up", "bot"],
  ])("does not offer or dispatch for %s from %s", async (trigger, role) => {
    const f = await seed("never", trigger, role);
    await handles.executor.continueRun(f.runId, "owner-computer-fixture");
    expect(f.offered[0]).not.toContain("user_computer_shell");
    expect(f.request).not.toHaveBeenCalled();
    expect(
      await p.externalEffect.count({ where: { runId: f.runId, kind: "user_computer_shell" } }),
    ).toBe(0);
  });
  it.each([false, true])(
    "settles live shell output durably without replay (lost=%s)",
    async (lost) => {
      const f = await seed();
      await handles.executor.continueRun(f.runId, "owner-computer-fixture");
      const card = await p.message.findFirstOrThrow({
        where: { runId: f.runId, role: "bot" },
        orderBy: { seq: "desc" },
      });
      await runAsTenant(f, () =>
        answerRunInput(handles.prisma, {
          ...f,
          messageId: card.id,
          answeredByUserId: f.userId,
          answer: "allow",
        }),
      );
      f.request.mockImplementation((_route, body) =>
        (async function* () {
          if (body.method === "provision") yield { ready: true };
          else if (body.method === "environment")
            yield { platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" };
          else {
            yield { type: "stdout", data: "live output" };
            await new Promise((resolve) => setTimeout(resolve, 1200));
            if (lost) throw new Error("private device output");
            yield { type: "exit", code: 0 };
          }
        })(),
      );
      await handles.executor.continueRun(f.runId, "owner-computer-fixture");
      // A live command outlasts the model turn. Wait for its durable terminal result.
      await vi.waitFor(
        async () => {
          const effect = await p.externalEffect.findFirstOrThrow({
            where: { runId: f.runId, kind: "user_computer_shell" },
          });
          expect(effect.status).toBe(lost ? "uncertain" : "completed");
          expect(effect.result).toMatchObject(
            lost ? { uncertain: true } : { code: 0, stdout: "live output" },
          );
          expect(JSON.stringify(effect.result)).not.toContain("private device output");
        },
        { timeout: 3000 },
      );
      expect(f.request.mock.calls.filter(([, body]) => body.method === "execute")).toHaveLength(1);
    },
  );
  it("keeps a lost command result uncertain across a retry", async () => {
    const f = await seed();
    await handles.executor.continueRun(f.runId, "owner-computer-fixture");
    const card = await p.message.findFirstOrThrow({
      where: { runId: f.runId, role: "bot" },
      orderBy: { seq: "desc" },
    });
    await runAsTenant(f, () =>
      answerRunInput(handles.prisma, {
        ...f,
        messageId: card.id,
        answeredByUserId: f.userId,
        answer: "allow",
      }),
    );
    f.request.mockImplementation((_route, body) =>
      (async function* () {
        if (body.method === "provision") yield { ready: true };
        else if (body.method === "environment")
          yield { platform: "darwin", home: "/Users/fixture", shell: "/bin/zsh" };
        else {
          yield { type: "stdout", data: "partial" };
          throw new Error("private device output");
        }
      })(),
    );
    await handles.executor.continueRun(f.runId, "owner-computer-fixture");
    const effect = await p.externalEffect.findFirstOrThrow({
      where: { runId: f.runId, kind: "user_computer_shell" },
    });
    expect(["executing", "uncertain"]).toContain(effect.status);
    expect(JSON.stringify(effect.result)).not.toContain("private device output");
    const count = f.request.mock.calls.length;
    await handles.executor.continueRun(f.runId, "owner-computer-retry");
    expect(f.request).toHaveBeenCalledTimes(count);
  });
});
