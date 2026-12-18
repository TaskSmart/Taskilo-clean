import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  ArtifactStore,
  JobPublisher,
  SandboxProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import { LocalAgentHomeStore, piSessionBotRoot, piSessionsRoot } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import {
  asSystem,
  claimOrganizationForDeletion,
  claimSpaceDeletionForMember,
  createDb,
  createOrganizationForUser,
  createRepos,
  createSpaceForMember,
  deleteClaimedSpaceForMember,
  LocalKeyProvider,
  listClaimedSpaceComputers,
  listStalledSpaceContentDeletions,
  renewSpaceDeletionClaim,
  runAsTenant,
  withLease,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SpaceDeletionDeps } from "./spaces/space-deletion.js";
import { deleteSpaceWithContent, finishStalledSpaceDeletions } from "./spaces/space-deletion.js";

const url = process.env.TASKILO_SPACE_CONTENT_DELETION_TEST_DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Space cleanup requires a disposable local taskilo_* database");

describe.skipIf(!url)("strict Space content deletion (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [],
    directories: string[] = [];
  beforeAll(() => {
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "space-deletion-test", key: randomBytes(32) }]),
      encryptContent: true,
    });
    system = asSystem(db.prisma, "Space cleanup fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await system.cloudAgent.deleteMany({ where: { userId: { in: users } } });
    await system.organization.deleteMany({
      where: { members: { some: { userId: { in: users } } } },
    });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
    await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  });
  async function fixture() {
    const userId = randomUUID();
    users.push(userId);
    await system.user.create({
      data: {
        id: userId,
        name: "Teardown fixture",
        email: `${userId}@example.test`,
        emailVerified: false,
      },
    });
    const org = await createOrganizationForUser(db.prisma, {
      userId,
      name: "Delete this organization",
    });
    const other = await createOrganizationForUser(db.prisma, {
      userId,
      name: "Keep this organization",
    });
    const target = await createSpaceForMember(db.prisma, {
      currentSpaceId: org.id,
      userId,
      name: "Delete this Space",
    });
    const actor: Actor = {
      userId,
      spaceId: target.id,
      email: `${userId}@example.test`,
      isDeploymentOwner: false,
    };
    const bot = await runAsTenant(actor, () =>
      createRepos(db.prisma).createBot(actor, {
        name: "Cleanup bot",
        title: "",
        description: "",
        instructions: "",
        notifyOnFinish: true,
        computerMode: "dedicated",
      }),
    );
    const computer = await system.computer.findFirstOrThrow({
      where: { bots: { some: { id: bot.id } } },
    });
    const providerRef = `offline-${randomUUID()}`;
    await system.computer.update({
      where: { id: computer.id },
      data: { state: "running", providerRef },
    });
    await system.message.create({
      data: {
        threadId: bot.threadId,
        seq: 0,
        role: "user",
        blocks: [{ kind: "text", text: "Encrypted cleanup fixture" }],
      },
    });
    const storageKey = `fixture-${randomUUID()}`;
    const artifact = await system.artifact.create({
      data: {
        spaceId: target.id,
        botId: bot.id,
        userId,
        name: "private.txt",
        mimeType: "text/plain",
        size: 7,
        hash: "hash",
        storageKey,
      },
    });
    const secret = await system.secret.create({
      data: {
        spaceId: target.id,
        userId,
        kind: "page-share",
        ciphertext: `offline-secret-${randomUUID()}`,
      },
    });
    const task = await system.task.create({
      data: {
        spaceId: target.id,
        botId: bot.id,
        threadId: bot.threadId,
        userId,
        prompt: "pending",
        status: "running",
      },
    });
    const run = await system.run.create({
      data: {
        spaceId: target.id,
        botId: bot.id,
        threadId: bot.threadId,
        userId,
        taskId: task.id,
        status: "running",
        trigger: "user",
        leaseOwner: "offline-worker",
        leaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    const routine = await system.routine.create({
      data: {
        spaceId: target.id,
        botId: bot.id,
        userId,
        name: "Pending",
        prompt: "pending",
        crons: [],
        active: true,
        webhookEnabled: true,
      },
    });
    const dataDir = await mkdtemp(path.join(tmpdir(), "taskilo-space-teardown-"));
    directories.push(dataDir);
    const home = new LocalAgentHomeStore(dataDir);
    const context = {
      operationId: "fixture",
      traceId: "fixture",
      userId,
      spaceId: target.id,
      signal: new AbortController().signal,
    };
    await home.writeFile(computer.homeKey, "private.txt", "private", context);
    await home.revise(computer.homeKey);
    const sessionRoot = piSessionBotRoot(piSessionsRoot(dataDir), userId, bot.id);
    await mkdir(sessionRoot, { recursive: true });
    await writeFile(path.join(sessionRoot, "session.jsonl"), "private");
    const events: string[] = [];
    const destroy = vi.fn(async () => {
      events.push("provider");
    });
    const removeArtifact = vi.fn(async () => {
      events.push("artifact");
    });
    const removeSecret = vi.fn(async () => {
      events.push("secret");
    });
    const cancel = vi.fn(async () => {}),
      enqueue = vi.fn(async () => {});
    const deps: SpaceDeletionDeps = {
      memoryProviders: { resolve: async () => null },
      prisma: db.prisma,
      dataDir,
      home,
      sandbox: { destroy } as unknown as SandboxProvider,
      artifacts: { remove: removeArtifact } as unknown as ArtifactStore,
      secrets: { delete: removeSecret } as unknown as SecretStore,
      jobs: {
        cancel,
        enqueue,
        cancelIn: (_tx: unknown, ...args: Parameters<typeof cancel>) => cancel(...args),
        enqueueIn: (_tx: unknown, ...args: Parameters<typeof enqueue>) => enqueue(...args),
      } as unknown as JobPublisher,
    };
    return {
      deps,
      userId,
      org,
      target,
      artifactId: artifact.id,
      other,
      bot,
      computer,
      providerRef,
      storageKey,
      secret,
      run,
      routine,
      home,
      sessionRoot,
      events,
      destroy,
      removeArtifact,
      removeSecret,
      cancel,
      enqueue,
    };
  }
  const remove = (
    f: Awaited<ReturnType<typeof fixture>>,
    options?: Parameters<typeof deleteSpaceWithContent>[3],
  ) =>
    deleteSpaceWithContent(f.deps, { userId: f.userId, spaceId: f.org.id }, f.target.id, options);
  const input = (f: Awaited<ReturnType<typeof fixture>>) => ({
    userId: f.userId,
    currentSpaceId: f.org.id,
    spaceId: f.target.id,
  });
  const kept = async (f: Awaited<ReturnType<typeof fixture>>) => {
    expect(await system.bot.findUnique({ where: { id: f.bot.id } })).not.toBeNull();
    expect(await system.artifact.findFirst({ where: { storageKey: f.storageKey } })).not.toBeNull();
    expect(await system.secret.findUnique({ where: { id: f.secret.id } })).not.toBeNull();
    expect(await system.spaceKey.count({ where: { spaceId: f.target.id } })).toBeGreaterThan(0);
  };

  it("cleans providers and files before cascading the Space and shredding its keys", async () => {
    const f = await fixture();
    f.removeSecret.mockImplementation(async () => {
      f.events.push("secret");
      await kept(f);
    });
    await expect(remove(f)).resolves.toEqual({ activeSpaceId: f.org.id });
    expect(f.events).toEqual(["provider", "artifact", "secret"]);
    expect(await system.space.findUnique({ where: { id: f.target.id } })).toBeNull();
    expect(await system.space.findUnique({ where: { id: f.org.id } })).not.toBeNull();
    expect(await system.organization.findUnique({ where: { id: f.org.id } })).not.toBeNull();
    expect(await system.spaceKey.count({ where: { spaceId: f.target.id } })).toBe(0);
    expect(f.cancel).toHaveBeenCalledWith(`run:${f.run.id}`);
    expect(f.cancel).toHaveBeenCalledWith(`routine:${f.routine.id}`);
    await expect(stat(f.home.pathFor(f.computer.homeKey))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(stat(f.sessionRoot)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("retains handles and keys on provider failure, then recovers the expired claim", async () => {
    const f = await fixture();
    f.destroy.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(remove(f)).rejects.toThrow("provider unavailable");
    await kept(f);
    expect(
      (await system.computer.findUniqueOrThrow({ where: { id: f.computer.id } })).providerRef,
    ).toBe(f.providerRef);
    expect(f.removeArtifact).not.toHaveBeenCalled();
    expect(
      (await listStalledSpaceContentDeletions(db.prisma)).some((s) => s.spaceId === f.target.id),
    ).toBe(true);
    await finishStalledSpaceDeletions(f.deps, new AbortController().signal);
    expect(await system.space.findUnique({ where: { id: f.target.id } })).toBeNull();
  });

  it("retains file inventory after storage failure and does not destroy a cleared handle twice", async () => {
    const f = await fixture();
    f.removeArtifact.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(remove(f)).rejects.toThrow("storage unavailable");
    await kept(f);
    expect(
      (await system.computer.findUniqueOrThrow({ where: { id: f.computer.id } })).providerRef,
    ).toBeNull();
    await remove(f);
    expect(f.destroy).toHaveBeenCalledOnce();
    expect(await system.space.findUnique({ where: { id: f.target.id } })).toBeNull();
  });

  it("retains secrets and rows if remote secret deletion fails", async () => {
    const f = await fixture();
    f.removeSecret.mockRejectedValueOnce(new Error("secret provider unavailable"));
    await expect(remove(f)).rejects.toThrow("secret provider unavailable");
    await kept(f);
    await remove(f);
    expect(await system.space.findUnique({ where: { id: f.target.id } })).toBeNull();
  });

  it("refuses default Spaces, nonowners and targets outside the current organization", async () => {
    const f = await fixture();
    await expect(
      deleteSpaceWithContent(f.deps, { userId: f.userId, spaceId: f.org.id }, f.org.id),
    ).rejects.toThrow("default space");
    await expect(
      deleteSpaceWithContent(f.deps, { userId: f.userId, spaceId: f.other.id }, f.target.id),
    ).rejects.toThrow("Space not found");
    await system.spaceMember.update({
      where: { spaceId_userId: { spaceId: f.target.id, userId: f.userId } },
      data: { role: "member" },
    });
    await expect(remove(f)).rejects.toThrow("Only the space owner");
    expect(f.destroy).not.toHaveBeenCalled();
    await kept(f);
  });

  it("fences an expired worker after another worker recovers its claim", async () => {
    const f = await fixture();
    const first = await claimSpaceDeletionForMember(db.prisma, input(f));
    const old = { ...input(f), claimId: first.claimId };

    expect(
      await system.space.updateMany({
        where: { id: f.target.id, deletionClaimId: first.claimId },
        data: { deletingAt: new Date(0) },
      }),
    ).toMatchObject({ count: 1 });
    const second = await claimSpaceDeletionForMember(db.prisma, input(f));
    expect(second.recovered).toBe(true);
    expect(second.claimId).not.toBe(first.claimId);
    expect(await listClaimedSpaceComputers(db.prisma, old)).toEqual([]);
    await withLease(
      db.prisma,
      `space-deletion:${f.target.id}`,
      { ttlMs: 120000 },
      async (lease) => {
        await expect(deleteClaimedSpaceForMember(db.prisma, { ...old, lease })).rejects.toThrow(
          "already in progress",
        );
      },
    );
    expect(await renewSpaceDeletionClaim(db.prisma, old)).toBe(false);
    await kept(f);
  });

  it("never steals even an expired organization-wide deletion claim", async () => {
    const f = await fixture();
    const claim = await claimOrganizationForDeletion(db.prisma, {
      userId: f.userId,
      organizationId: f.org.id,
    });
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await expect(claimSpaceDeletionForMember(db.prisma, input(f))).rejects.toThrow(
      "already in progress",
    );
    expect(
      (await system.space.findUniqueOrThrow({ where: { id: f.target.id } })).deletionClaimId,
    ).toBe(claim.claimId);
    await kept(f);
  });

  it("waits for an in-flight provisioner before destroying or discarding anything", async () => {
    const f = await fixture();
    await system.computer.update({ where: { id: f.computer.id }, data: { state: "booting" } });
    await expect(remove(f)).rejects.toThrow("still stopping");
    expect(f.destroy).not.toHaveBeenCalled();
    await kept(f);
  });

  it("admits only one simultaneous cleanup generation", async () => {
    const f = await fixture();
    const attempts = await Promise.allSettled([
      claimSpaceDeletionForMember(db.prisma, input(f)),
      claimSpaceDeletionForMember(db.prisma, input(f)),
    ]);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.filter((a) => a.status === "rejected")).toHaveLength(1);
    await kept(f);
  });

  it("returns a live default selection when deleting the active Space", async () => {
    const f = await fixture();
    await expect(
      deleteSpaceWithContent(f.deps, { userId: f.userId, spaceId: f.target.id }, f.target.id),
    ).resolves.toEqual({ activeSpaceId: f.org.id });
  });

  it("rejects deleting the member's last joined Space in this organization", async () => {
    const f = await fixture();
    await system.spaceMember.delete({
      where: { spaceId_userId: { spaceId: f.org.id, userId: f.userId } },
    });
    await expect(
      deleteSpaceWithContent(f.deps, { userId: f.userId, spaceId: f.target.id }, f.target.id),
    ).rejects.toThrow("last remaining space");
    expect(f.destroy).not.toHaveBeenCalled();
    await kept(f);
  });

  it("preserves another Space's private bots and artifact inventory", async () => {
    const f = await fixture();
    const sibling = await system.bot.create({
      data: { spaceId: f.org.id, userId: f.userId, name: "Keep", color: "blue" },
    });
    const siblingArtifact = await system.artifact.create({
      data: {
        spaceId: f.org.id,
        userId: f.userId,
        botId: sibling.id,
        name: "Keep.txt",
        mimeType: "text/plain",
        hash: "fixture",
        size: 1,
        storageKey: `keep-${randomUUID()}`,
      },
    });
    await remove(f);
    expect(await system.artifact.findUnique({ where: { id: siblingArtifact.id } })).not.toBeNull();
    expect(f.removeArtifact).toHaveBeenCalledTimes(1);
    expect(await system.bot.findUnique({ where: { id: sibling.id } })).not.toBeNull();
    expect(await system.space.count({ where: { organizationId: f.org.id } })).toBe(1);
  });

  it("keeps a timed-out provider's handle and fences its eventual completion", async () => {
    const f = await fixture();
    let finish!: () => void;
    f.destroy.mockImplementation(() => {
      const pendingResult = deferred<void>();
      finish = pendingResult.resolve;
      return pendingResult.promise;
    });
    vi.stubEnv("SPACE_TEARDOWN_TIMEOUT_MS", "300");
    const pending = remove(f)
      .catch((error) => error)
      .finally(() => vi.unstubAllEnvs());
    await vi.waitFor(() => expect(f.destroy).toHaveBeenCalledOnce());
    expect(await pending).toMatchObject({ message: "Space bot teardown timed out" });
    finish();
    await flush();
    expect(
      (await system.computer.findUniqueOrThrow({ where: { id: f.computer.id } })).providerRef,
    ).toBe(f.providerRef);
    expect(f.removeArtifact).not.toHaveBeenCalled();
    await kept(f);
  });

  it("blocks new content through the existing database admission guards", async () => {
    const f = await fixture();
    await claimSpaceDeletionForMember(db.prisma, input(f));
    await expect(
      system.bot.create({
        data: { spaceId: f.target.id, userId: f.userId, name: "Late", color: "blue" },
      }),
    ).rejects.toThrow();
    await expect(
      system.artifact.update({
        where: { id: f.artifactId },
        data: { storageKey: "late-provider-handle" },
      }),
    ).rejects.toThrow();
    await expect(
      system.secret.update({
        where: { id: f.secret.id },
        data: { ciphertext: "late-secret-handle" },
      }),
    ).rejects.toThrow();
    await expect(
      system.computer.update({ where: { id: f.computer.id }, data: { state: "booting" } }),
    ).rejects.toThrow();
    const sibling = await system.bot.create({
      data: { spaceId: f.org.id, userId: f.userId, name: "Allowed sibling", color: "blue" },
    });
    await expect(
      system.bot.update({ where: { id: sibling.id }, data: { spaceId: f.target.id } }),
    ).rejects.toThrow();
    expect(await system.bot.count({ where: { spaceId: f.target.id } })).toBe(1);
    await system.space.update({ where: { id: f.target.id }, data: { deletingAt: new Date(0) } });
    await expect(
      system.bot.create({
        data: { spaceId: f.target.id, userId: f.userId, name: "Still closed", color: "blue" },
      }),
    ).rejects.toThrow();
    await kept(f);
  });

  it("rejects a serializable writer whose snapshot predates the deletion claim", async () => {
    const f = await fixture();
    let proceed!: () => void, started!: () => void;
    const gateDeferred = deferred<void>();
    proceed = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const readyDeferred = deferred<void>();
    started = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const writer = system
      .$transaction(
        async (tx) => {
          await tx.space.findUniqueOrThrow({ where: { id: f.target.id } });
          started();
          await gate;
          await tx.bot.create({
            data: { spaceId: f.target.id, userId: f.userId, name: "Old snapshot", color: "blue" },
          });
        },
        { isolationLevel: "Serializable" },
      )
      .catch((error) => error);
    await ready;
    await claimSpaceDeletionForMember(db.prisma, input(f));
    proceed();
    expect(await writer).toBeInstanceOf(Error);
    expect(await system.bot.count({ where: { spaceId: f.target.id } })).toBe(1);
  });

  it("waits for an already admitted writer and retains its cleanup inventory", async () => {
    const f = await fixture();
    let proceed!: () => void, started!: () => void;
    const gateDeferred = deferred<void>();
    proceed = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const readyDeferred = deferred<void>();
    started = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const writer = system.$transaction(async (tx) => {
      const bot = await tx.bot.create({
        data: { spaceId: f.target.id, userId: f.userId, name: "Admitted first", color: "blue" },
      });
      started();
      await gate;
      return bot;
    });
    await ready;
    let claimed = false;
    const claim = claimSpaceDeletionForMember(db.prisma, input(f)).then((value) => {
      claimed = true;
      return value;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(claimed).toBe(false);
    proceed();
    const bot = await writer;
    await claim;
    expect(await system.bot.findUnique({ where: { id: bot.id } })).not.toBeNull();
    expect(await system.bot.count({ where: { spaceId: f.target.id } })).toBe(2);
  });

  it("stops after membership is revoked during a provider operation", async () => {
    const f = await fixture();
    let finish!: () => void;
    f.destroy.mockImplementation(() => {
      const pendingResult = deferred<void>();
      finish = pendingResult.resolve;
      return pendingResult.promise;
    });
    const pending = remove(f).catch((error) => error);
    await vi.waitFor(() => expect(f.destroy).toHaveBeenCalledOnce());
    await system.spaceMember.delete({
      where: { spaceId_userId: { spaceId: f.target.id, userId: f.userId } },
    });
    finish();
    expect(await pending).toBeInstanceOf(Error);
    await kept(f);
    expect(f.removeArtifact).not.toHaveBeenCalled();
  });
});
