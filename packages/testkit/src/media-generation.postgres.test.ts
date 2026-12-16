import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeMediaGenerationProvider } from "@rakazo/adapters";
import type { createApp } from "@rakazo/api/app";
import {
  answerRunInput,
  asSystem,
  bootstrapUserSpace,
  createRepos,
  describeRowSecurity,
  drainUnscopedDatabaseAccess,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.TASKILO_MEDIA_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_standalone_files_"))
)
  throw new Error("Requires a disposable local taskilo_standalone_files_ database");
const postgres = url ? describe : describe.skip;
postgres("media generation through the actual executor and restricted PostgreSQL", () => {
  let handles: Awaited<ReturnType<typeof createApp>>;
  let p: Awaited<ReturnType<typeof createApp>>["prisma"];
  const media = new FakeMediaGenerationProvider();
  const dataDir = mkdtempSync(join(tmpdir(), "taskilo-media-executor-"));
  const users: string[] = [],
    organizations: string[] = [];
  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url!);
    vi.stubEnv("REALTIME_DATABASE_URL", url!);
    const { createApp } = await import("@rakazo/api/app");
    handles = await createApp({
      databaseUrl: url!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      defaultProvider: "scripted",
      defaultModel: "scripted",
      mediaGeneration: media,
    });
    p = asSystem(handles.prisma, "media executor fixtures");
    expect(await describeRowSecurity(handles.prisma)).toMatchObject({ enforced: true });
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
  async function seed() {
    const userId = randomUUID();
    users.push(userId);
    await p.user.create({ data: { id: userId, name: "Fixture", email: `${userId}@example.test` } });
    const { spaceId } = await bootstrapUserSpace(p, { id: userId });
    const space = await p.space.findUniqueOrThrow({ where: { id: spaceId } });
    organizations.push(space.organizationId);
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
    const task = await p.task.create({
      data: { ...scope, prompt: "Create a lighthouse image", status: "queued" },
    });
    const run = await p.run.create({
      data: { ...scope, taskId: task.id, status: "queued", trigger: "user" },
    });
    await p.actionApprovalRule.create({
      data: {
        spaceId,
        createdByUserId: userId,
        effect: "require_approval",
        matchKind: "tool",
        matchValue: "generate_image",
      },
    });
    return { ...scope, runId: run.id };
  }
  it.each(["allow", "deny"] as const)(
    "%s gates billed generation and restores the approved prompt",
    async (answer) => {
      const f = await seed();
      const generate = vi.spyOn(media, "generateImage");
      let turns = 0;
      vi.spyOn(handles.runtime, "run").mockImplementation(async function* (request) {
        expect(request.tools?.map((tool) => tool.name)).toContain("generate_image");
        yield {
          type: "tool",
          name: "generate_image",
          args: {
            prompt:
              turns++ && answer === "allow" ? "unapproved replacement" : "approved lighthouse",
          },
          executionId: "media-approval",
        };
        yield { type: "done", text: "Done" };
      });
      await handles.executor.continueRun(f.runId, "media-fixture");
      expect((await p.run.findUniqueOrThrow({ where: { id: f.runId } })).status).toBe(
        "waiting_input",
      );
      expect(generate).not.toHaveBeenCalled();
      expect(
        await p.externalEffect.count({ where: { runId: f.runId, kind: "media_generation_job" } }),
      ).toBe(0);
      const card = await p.message.findFirstOrThrow({
        where: { runId: f.runId, role: "bot" },
        orderBy: { seq: "desc" },
      });
      expect(
        await runAsTenant(f, () =>
          answerRunInput(handles.prisma, {
            ...f,
            messageId: card.id,
            answeredByUserId: f.userId,
            answer,
          }),
        ),
      ).toBe(true);
      await handles.executor.continueRun(f.runId, "media-fixture");
      expect((await p.run.findUniqueOrThrow({ where: { id: f.runId } })).status).toBe("completed");
      expect(generate).toHaveBeenCalledTimes(answer === "allow" ? 1 : 0);
      if (answer === "allow") {
        expect(generate.mock.calls[0]?.[0]).toEqual({ prompt: "approved lighthouse" });
        const artifact = await p.artifact.findFirstOrThrow({ where: { runId: f.runId } });
        expect(artifact.mimeType).toBe("image/png");
        const disk = readFileSync(join(dataDir, "artifacts", f.spaceId, artifact.storageKey));
        expect(disk.subarray(0, 8)).not.toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        await handles.executor.continueRun(f.runId, "media-replay");
        expect(generate).toHaveBeenCalledTimes(1);
        expect(await p.artifact.count({ where: { runId: f.runId } })).toBe(1);
      }
    },
  );
  it("rejects a runtime-invented call when disabled without reserving billing", async () => {
    const f = await seed();
    await p.bot.update({
      where: { id: f.botId },
      data: { disabledBuiltinTools: ["generate_image", "generate_video"] },
    });
    const generate = vi.spyOn(media, "generateImage");
    vi.spyOn(handles.runtime, "run").mockImplementation(async function* (request) {
      expect(request.tools?.map((tool) => tool.name)).not.toContain("generate_image");
      yield {
        type: "tool",
        name: "generate_image",
        args: { prompt: "forbidden" },
        executionId: "invented-media",
      };
      yield { type: "done", text: "Done" };
    });
    await handles.executor.continueRun(f.runId, "media-fixture");
    expect(generate).not.toHaveBeenCalled();
    expect(await p.externalEffect.count({ where: { runId: f.runId } })).toBe(0);
  });
});
