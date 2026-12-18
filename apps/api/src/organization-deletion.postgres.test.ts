import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  ArtifactStore,
  BillingProvider,
  JobPublisher,
  SandboxProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import {
  LocalAgentHomeStore,
  piSessionBotRoot,
  piSessionsRoot,
  provisionComputer,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { deferred, flush } from "@rakazo/core/test-async";
import {
  asSystem,
  claimOrganizationForDeletion,
  createDb,
  createOrganizationForUser,
  createRepos,
  requireMembership,
  runAsSystem,
  runAsTenant,
  withLease,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBillingService } from "./billing/billing.js";
import { expireCheckoutLease } from "./billing/checkout-lease.test-support.js";
import type { OrganizationDeletionDeps } from "./organization-deletion.js";
import { deleteOrganization, finishStalledOrganizationDeletions } from "./organization-deletion.js";

const url = process.env.TASKILO_ORGANIZATION_TEARDOWN_TEST_DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Organization teardown requires a disposable local taskilo_* database");

describe.skipIf(!url)("strict organization teardown (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [],
    directories: string[] = [];
  beforeAll(() => {
    db = createDb(url!, { encryptContent: false });
    system = asSystem(db.prisma, "organization teardown fixture");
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
    const actor: Actor = {
      userId,
      spaceId: org.id,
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
    const storageKey = `fixture-${randomUUID()}`;
    await system.artifact.create({
      data: {
        spaceId: org.id,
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
        spaceId: org.id,
        userId,
        kind: "page-share",
        ciphertext: `offline-secret-${randomUUID()}`,
      },
    });
    const task = await system.task.create({
      data: {
        spaceId: org.id,
        botId: bot.id,
        threadId: bot.threadId,
        userId,
        prompt: "pending",
        status: "running",
      },
    });
    const run = await system.run.create({
      data: {
        spaceId: org.id,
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
        spaceId: org.id,
        botId: bot.id,
        userId,
        name: "Pending",
        prompt: "pending",
        crons: [],
        active: true,
        webhookEnabled: true,
      },
    });
    const dataDir = await mkdtemp(path.join(tmpdir(), "taskilo-org-teardown-"));
    directories.push(dataDir);
    const home = new LocalAgentHomeStore(dataDir);
    const context = {
      operationId: "fixture",
      traceId: "fixture",
      userId,
      spaceId: org.id,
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
    const cancelBilling = vi.fn(async () => {
      events.push("billing");
    });
    const cancel = vi.fn(async () => {}),
      enqueue = vi.fn(async () => {});
    const deps: OrganizationDeletionDeps = {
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
      billing: { cancelOrganizationSubscriptions: cancelBilling },
    };
    return {
      deps,
      userId,
      org,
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
      cancelBilling,
      cancel,
      enqueue,
    };
  }
  const remove = (
    f: Awaited<ReturnType<typeof fixture>>,
    options?: Parameters<typeof deleteOrganization>[3],
  ) => deleteOrganization(f.deps, f.userId, f.org.id, options);
  const space = (id: string) => system.space.findUniqueOrThrow({ where: { id } });

  it("cancels billing first and removes all inventories before the final cascade", async () => {
    const f = await fixture();
    await remove(f);
    expect(f.events).toEqual(["billing", "provider", "artifact", "secret"]);
    expect(f.cancel).toHaveBeenCalledWith(`run:${f.run.id}`);
    expect(f.cancel).toHaveBeenCalledWith(`routine:${f.routine.id}`);
    expect(await system.organization.findUnique({ where: { id: f.org.id } })).toBeNull();
    expect(await system.organization.findUnique({ where: { id: f.other.id } })).not.toBeNull();
    await expect(stat(f.home.pathFor(f.computer.homeKey))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(stat(f.sessionRoot)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await system.secret.count({ where: { spaceId: f.org.id } })).toBe(0);
  });

  it("retains a taken-over account deletion claim when billing fails and can resume it", async () => {
    const f = await fixture();
    const oldClaimId = `account-deletion:${f.userId}`;
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0), deletionClaimId: oldClaimId },
    });
    f.cancelBilling.mockRejectedValueOnce(new Error("billing unavailable"));
    await expect(remove(f)).rejects.toThrow("billing unavailable");
    const parked = await space(f.org.id);
    expect(parked).toMatchObject({
      deletingAt: new Date(0),
      deletionClaimId: expect.stringContaining(`organization-deletion:${f.org.id}:`),
    });
    expect(parked?.deletionClaimId).not.toBe(oldClaimId);
    expect(f.destroy).not.toHaveBeenCalled();
    expect(f.removeArtifact).not.toHaveBeenCalled();
    expect(
      await readFile(path.join(f.home.pathFor(f.computer.homeKey), "private.txt"), "utf8"),
    ).toBe("private");
    await remove(f);
    expect(await system.space.findUnique({ where: { id: f.org.id } })).toBeNull();
    expect(f.cancelBilling).toHaveBeenCalledTimes(2);
  });

  it("releases a fresh claim on billing failure without touching content or providers", async () => {
    const f = await fixture();
    f.cancelBilling.mockRejectedValueOnce(new Error("billing unavailable"));
    await expect(remove(f)).rejects.toThrow("billing unavailable");
    expect(await space(f.org.id)).toMatchObject({ deletingAt: null, deletionClaimId: null });
    expect(f.destroy).not.toHaveBeenCalled();
    expect(
      await readFile(path.join(f.home.pathFor(f.computer.homeKey), "private.txt"), "utf8"),
    ).toBe("private");
  });

  it("retains a failed provider handle and retries it before any local cleanup", async () => {
    const f = await fixture();
    f.destroy.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(remove(f)).rejects.toThrow("provider unavailable");
    expect(await system.computer.findUnique({ where: { id: f.computer.id } })).toMatchObject({
      providerRef: f.providerRef,
    });
    expect(f.removeArtifact).not.toHaveBeenCalled();
    expect(await space(f.org.id)).toMatchObject({
      deletingAt: new Date(0),
      deletionClaimId: expect.stringContaining("organization-deletion:"),
    });
    await remove(f);
    expect(f.destroy).toHaveBeenCalledTimes(2);
  });

  it("keeps listing rows after artifact failure and does not destroy a cleared handle again", async () => {
    const f = await fixture();
    f.removeArtifact.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(remove(f)).rejects.toThrow("storage unavailable");
    expect(await system.computer.findUnique({ where: { id: f.computer.id } })).toMatchObject({
      providerRef: null,
    });
    expect(await system.artifact.count({ where: { spaceId: f.org.id } })).toBe(1);
    expect(await system.bot.count({ where: { id: f.bot.id } })).toBe(1);
    expect(await system.run.findUnique({ where: { id: f.run.id } })).toMatchObject({
      status: "cancelled",
      leaseOwner: null,
    });
    expect(await system.routine.findUnique({ where: { id: f.routine.id } })).toMatchObject({
      active: false,
      webhookEnabled: false,
    });
    await remove(f);
    expect(f.destroy).toHaveBeenCalledTimes(1);
  });

  it("retains homes and secret rows for recovery after a home removal failure", async () => {
    const f = await fixture();
    const homeRemove = vi
      .spyOn(f.home, "remove")
      .mockRejectedValueOnce(new Error("home unavailable"));
    await expect(remove(f)).rejects.toThrow("home unavailable");
    expect(await system.computer.count({ where: { id: f.computer.id } })).toBe(1);
    expect(f.removeSecret).not.toHaveBeenCalled();
    await remove(f);
    expect(homeRemove).toHaveBeenCalledWith(f.computer.homeKey);
    expect(await system.organization.findUnique({ where: { id: f.org.id } })).toBeNull();
  });

  it("retains sealed secret references until remote deletion succeeds", async () => {
    const f = await fixture();
    f.removeSecret.mockRejectedValueOnce(new Error("secret provider unavailable"));
    await expect(remove(f)).rejects.toThrow("secret provider unavailable");
    expect(await system.secret.findUnique({ where: { id: f.secret.id } })).not.toBeNull();
    await remove(f);
    expect(f.removeSecret).toHaveBeenCalledTimes(2);
  });

  it("does not release a recovered claim when billing subsequently fails", async () => {
    const f = await fixture();
    f.removeArtifact.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(remove(f)).rejects.toThrow("storage unavailable");
    f.cancelBilling.mockRejectedValueOnce(new Error("billing unavailable"));
    await expect(remove(f)).rejects.toThrow("billing unavailable");
    expect((await space(f.org.id)).deletionClaimId).toContain("organization-deletion:");
    await remove(f);
  });

  it("bounds a hung provider and fences a late completion after claim takeover", async () => {
    const f = await fixture();
    let finish!: () => void, opened!: () => void;
    const openingDeferred = deferred<void>();
    opened = openingDeferred.resolve;
    const opening = openingDeferred.promise;
    f.destroy.mockImplementationOnce(async () => {
      opened();
      const finishGate = deferred();
      finish = finishGate.resolve;
      await finishGate.promise;
    });
    const attempt = remove(f, { timeoutMs: 1000 });
    const rejection = expect(attempt).rejects.toThrow("timed out");
    await opening;
    await rejection;
    expect(await system.computer.findUnique({ where: { id: f.computer.id } })).toMatchObject({
      providerRef: f.providerRef,
    });
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    const next = await claimOrganizationForDeletion(db.prisma, {
      userId: f.userId,
      organizationId: f.org.id,
    });
    finish();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await space(f.org.id)).toMatchObject({ deletionClaimId: next.claimId });
    expect(await system.computer.findUnique({ where: { id: f.computer.id } })).toMatchObject({
      providerRef: f.providerRef,
    });
    expect(f.removeArtifact).not.toHaveBeenCalled();
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await remove(f);
  });

  it("recovery resumes an expired partial cleanup", async () => {
    const f = await fixture();
    f.removeArtifact.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(remove(f)).rejects.toThrow("storage unavailable");
    await finishStalledOrganizationDeletions(f.deps, new AbortController().signal);
    expect(await system.organization.findUnique({ where: { id: f.org.id } })).toBeNull();
  });

  it("leaves a provisioning computer claimed until its handle is known", async () => {
    const f = await fixture();
    await system.computer.update({
      where: { id: f.computer.id },
      data: { state: "booting", providerRef: null },
    });
    await expect(remove(f)).rejects.toThrow("still stopping");
    expect(f.destroy).not.toHaveBeenCalled();
    expect(f.removeArtifact).not.toHaveBeenCalled();
    await system.computer.update({
      where: { id: f.computer.id },
      data: { state: "running", providerRef: f.providerRef },
    });
    await remove(f);
  });

  it("compensates an admitted computer launch that returns after the deletion claim", async () => {
    const f = await fixture();
    await system.computer.update({
      where: { id: f.computer.id },
      data: { state: "stopped", providerRef: null },
    });
    let entered!: () => void, resume!: () => void;
    const startedDeferred = deferred<void>();
    entered = startedDeferred.resolve;
    const started = startedDeferred.promise;
    const returnedDeferred = deferred<void>();
    resume = returnedDeferred.resolve;
    const returned = returnedDeferred.promise;
    const ref = {
      id: f.computer.id,
      botId: f.computer.homeKey,
      kind: "docker" as const,
      providerRef: "late-offline-provider",
      fresh: true,
    };
    const stop = vi.fn(async () => {}),
      destroy = vi.fn(async () => {}),
      releaseScreen = vi.fn(async () => {});
    const sandbox = {
      provision: vi.fn(async () => {
        entered();
        await returned;
        return ref;
      }),
      prepare: vi.fn(async () => {}),
      stop,
      destroy,
      releaseScreen,
    } as unknown as SandboxProvider;
    const boot = runAsSystem("synthetic admitted computer launch", () =>
      provisionComputer(
        {
          ...f.deps,
          sandbox,
          events: {} as Parameters<typeof provisionComputer>[0]["events"],
        },
        f.computer.id,
        {
          operationId: "late-boot",
          traceId: "late-boot",
          userId: f.userId,
          spaceId: f.org.id,
          botId: f.bot.id,
          signal: new AbortController().signal,
        },
      ),
    );
    const rejected = expect(boot).rejects.toThrow("Computer is busy");
    await started;
    await expect(remove(f)).rejects.toThrow("still stopping");
    expect(f.destroy).not.toHaveBeenCalled();
    resume();
    await rejected;
    expect(destroy).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    expect(releaseScreen).toHaveBeenCalledOnce();
    expect(await system.computer.findUniqueOrThrow({ where: { id: f.computer.id } })).toMatchObject(
      { state: "error", providerRef: null },
    );
    await expect(
      system.computer.update({ where: { id: f.computer.id }, data: { state: "booting" } }),
    ).rejects.toThrow("Organization deletion is in progress");
    await remove(f);
    expect(await system.organization.findUnique({ where: { id: f.org.id } })).toBeNull();
  });

  it("fails closed for a foreign owner before reaching billing", async () => {
    const f = await fixture();
    await expect(deleteOrganization(f.deps, randomUUID(), f.org.id)).rejects.toThrow(
      "Resource not found",
    );
    expect(f.cancelBilling).not.toHaveBeenCalled();
  });

  it("destroys every provider before deleting any local artifact or home", async () => {
    const f = await fixture();
    await system.computer.create({
      data: {
        spaceId: f.org.id,
        userId: f.userId,
        kind: f.computer.kind,
        scopeKey: randomUUID(),
        homeKey: randomUUID(),
        providerRef: "second-offline-provider",
        state: "running",
      },
    });
    f.destroy
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("second provider failed"));
    await expect(remove(f)).rejects.toThrow("second provider failed");
    expect(f.removeArtifact).not.toHaveBeenCalled();
    expect(f.removeSecret).not.toHaveBeenCalled();
    const remaining = await system.computer.findMany({
      where: { spaceId: f.org.id, providerRef: { not: null } },
    });
    expect(remaining).toHaveLength(1);
    await remove(f);
    expect(f.destroy).toHaveBeenCalledTimes(3);
  });

  it("rejects a late artifact insert during cleanup without losing existing inventory", async () => {
    const f = await fixture();
    const lateKey = `late-${randomUUID()}`;
    f.removeArtifact.mockImplementationOnce(async () => {
      await system.artifact.create({
        data: {
          spaceId: f.org.id,
          botId: f.bot.id,
          userId: f.userId,
          name: "late.txt",
          mimeType: "text/plain",
          size: 1,
          hash: "late",
          storageKey: lateKey,
        },
      });
    });
    await expect(remove(f)).rejects.toThrow("Organization deletion is in progress");
    expect(await system.bot.count({ where: { id: f.bot.id } })).toBe(1);
    await remove(f);
    expect(await system.artifact.count({ where: { storageKey: lateKey } })).toBe(0);
  });

  it("queues cloud cancellation and keeps its durable handle until terminal confirmation", async () => {
    const f = await fixture();
    const agent = await system.cloudAgent.create({
      data: {
        operationKey: randomUUID(),
        providerKey: "offline-provider",
        userId: f.userId,
        spaceId: f.org.id,
        botId: f.bot.id,
        threadId: f.bot.threadId,
        title: "Pending cloud agent",
        launchRequest: {},
        remoteId: "offline-remote",
      },
    });
    await expect(remove(f)).rejects.toThrow("still stopping");
    expect(await system.cloudAgent.findUnique({ where: { id: agent.id } })).toMatchObject({
      cancelRequested: true,
      remoteId: "offline-remote",
    });
    expect(f.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ name: "cloud_agent.poll", payload: { agentId: agent.id } }),
    );
    expect(f.destroy).not.toHaveBeenCalled();
    await system.cloudAgent.update({
      where: { id: agent.id },
      data: { status: "cancelled", cancelRequested: false, nextPollAt: null },
    });
    await remove(f);
    expect(await system.cloudAgent.findUnique({ where: { id: agent.id } })).toBeNull();
  });

  it("aborts hung billing without releasing its lease early or syncing a late provider result", async () => {
    const f = await fixture();
    let finish!: () => void, opened!: () => void;
    const openingDeferred = deferred<void>();
    opened = openingDeferred.resolve;
    const opening = openingDeferred.promise;
    const sync = vi.fn(async () => null);
    const provider = {
      describe: () => ({ capabilities: { modelCredits: false } }),
      cancelCustomerSubscriptions: async () => {
        opened();
        const finishGate = deferred();
        finish = finishGate.resolve;
        await finishGate.promise;
      },
      getCustomerSubscription: sync,
    } as unknown as BillingProvider;
    await system.billingAccount.create({
      data: { organizationId: f.org.id, customerId: `offline-${randomUUID()}` },
    });
    f.deps.billing = createBillingService({
      prisma: db.prisma,
      provider,
      webOrigin: "https://app.example.test",
    });
    const attempt = remove(f, { timeoutMs: 1000 });
    const rejection = expect(attempt).rejects.toThrow("timed out");
    await opening;
    await rejection;

    const key = `billing-checkout:${f.org.id}`;
    const current = async () =>
      (
        await system.$queryRaw<
          Array<{ fence: bigint }>
        >`SELECT "fence" FROM "leases" WHERE "key" = ${key}`
      )[0];
    expect(await current()).toBeDefined();
    expect(f.destroy).not.toHaveBeenCalled();
    await expireCheckoutLease(system, f.org.id);
    await withLease(system, key, { ttlMs: 120000 }, async (next) => {
      finish();
      await flush();
      expect(await current()).toMatchObject({ fence: BigInt(next.fence) });
      expect(sync).not.toHaveBeenCalled();
    });
    // Keep this intentionally interrupted fixture out of the later recovery sweep.
    await system.organization.delete({ where: { id: f.org.id } });
  });

  it("refuses deletion when a billing account exists but its provider is unavailable", async () => {
    const f = await fixture();
    delete f.deps.billing;
    await system.billingAccount.create({
      data: { organizationId: f.org.id, customerId: `offline-${randomUUID()}` },
    });
    await expect(remove(f)).rejects.toThrow("Billing must be available");
    expect(await space(f.org.id)).toMatchObject({ deletingAt: null, deletionClaimId: null });
    expect(f.destroy).not.toHaveBeenCalled();
  });

  it("rejects tenant and system inserts throughout a live or expired deletion claim", async () => {
    const f = await fixture();
    await claimOrganizationForDeletion(db.prisma, { userId: f.userId, organizationId: f.org.id });
    const data = {
      spaceId: f.org.id,
      botId: f.bot.id,
      userId: f.userId,
      name: "late.txt",
      mimeType: "text/plain",
      size: 1,
      hash: "late",
      storageKey: randomUUID(),
    };
    await expect(system.artifact.create({ data })).rejects.toThrow(
      "Organization deletion is in progress",
    );
    const actor: Actor = {
      userId: f.userId,
      spaceId: f.org.id,
      email: "fixture@example.test",
      isDeploymentOwner: false,
    };
    await expect(runAsTenant(actor, () => db.prisma.artifact.create({ data }))).rejects.toThrow(
      "Organization deletion is in progress",
    );
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await expect(system.artifact.create({ data })).rejects.toThrow(
      "Organization deletion is in progress",
    );
    await expect(
      system.artifact.create({ data: { ...data, botId: null, spaceId: f.other.id } }),
    ).resolves.toMatchObject({ spaceId: f.other.id });
    await remove(f);
  });

  it("protects secret/file references and rejects moving content out of a claimed organization", async () => {
    const f = await fixture();
    await claimOrganizationForDeletion(db.prisma, { userId: f.userId, organizationId: f.org.id });
    await expect(
      system.secret.update({ where: { id: f.secret.id }, data: { ciphertext: "replacement" } }),
    ).rejects.toThrow("Organization deletion is in progress");
    await expect(
      system.artifact.updateMany({
        where: { storageKey: f.storageKey },
        data: { storageKey: "replacement" },
      }),
    ).rejects.toThrow("Organization deletion is in progress");
    await expect(
      system.artifact.updateMany({
        where: { storageKey: f.storageKey },
        data: { spaceId: f.other.id },
      }),
    ).rejects.toThrow("Organization deletion is in progress");
    expect(await system.secret.findUnique({ where: { id: f.secret.id } })).toMatchObject({
      ciphertext: f.secret.ciphertext,
    });
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await remove(f);
  });

  it("rejects a selected claimed Space and chooses a live membership without changing account", async () => {
    const f = await fixture();
    await claimOrganizationForDeletion(db.prisma, { userId: f.userId, organizationId: f.org.id });
    await expect(
      requireMembership(system, { id: f.userId, email: `${f.userId}@example.test` }, f.org.id),
    ).rejects.toThrow("No personal space");
    await expect(
      requireMembership(system, { id: f.userId, email: `${f.userId}@example.test` }),
    ).resolves.toMatchObject({
      userId: f.userId,
      spaceId: f.other.id,
    });
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await remove(f);
  });

  it("lets an already admitted insert commit before the organization claim takes ownership", async () => {
    const f = await fixture();
    let release!: () => void, inserted!: () => void;
    const openedDeferred = deferred<void>();
    inserted = openedDeferred.resolve;
    const opened = openedDeferred.promise;
    const heldDeferred = deferred<void>();
    release = heldDeferred.resolve;
    const held = heldDeferred.promise;
    const writing = runAsSystem("hold an admitted synthetic insert", () =>
      db.prisma.$transaction(async (tx) => {
        await tx.artifact.create({
          data: {
            spaceId: f.org.id,
            userId: f.userId,
            botId: f.bot.id,
            name: "admitted.txt",
            mimeType: "text/plain",
            size: 1,
            hash: "admitted",
            storageKey: "admitted",
          },
        });
        inserted();
        await held;
      }),
    );
    await opened;
    let claimed = false;
    const claiming = claimOrganizationForDeletion(db.prisma, {
      userId: f.userId,
      organizationId: f.org.id,
    }).then((value) => {
      claimed = true;
      return value;
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(claimed).toBe(false);
    release();
    await writing;
    await claiming;
    expect(await system.artifact.count({ where: { spaceId: f.org.id } })).toBe(2);
    await system.space.updateMany({
      where: { organizationId: f.org.id },
      data: { deletingAt: new Date(0) },
    });
    await remove(f);
    expect(f.removeArtifact).toHaveBeenCalledWith(
      "admitted",
      expect.objectContaining({ spaceId: f.org.id }),
    );
  });
});
