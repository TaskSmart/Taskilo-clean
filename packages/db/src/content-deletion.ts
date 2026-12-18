import type { Prisma } from "./database/client.js";
import { cancelRunsInTransaction } from "./runs/cancel-runs.js";
import { SpaceDeletionInProgressError } from "./spaces/spaces.js";

// Polling uses the shared lease table. Keep even a terminal handle until the last poller has released it.
function pendingAgents(tx: Prisma.TransactionClient, spaceIds: string[]) {
  return tx.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM cloud_agents a
    WHERE a."spaceId" = ANY(${spaceIds}::text[])
      AND (a.status = 'running' OR a."nextPollAt" IS NOT NULL OR EXISTS (
        SELECT 1 FROM leases l WHERE l.key = 'cloud-agent:' || a.id AND l."expiresAt" > clock_timestamp()
      ))`;
}

/** Internal primitive: the caller must hold and verify its deletion claim in this transaction. */
export async function prepareContentDeletion(tx: Prisma.TransactionClient, spaceIds: string[]) {
  const scope = { spaceId: { in: spaceIds } };
  const runs = await tx.run.findMany({ where: scope, select: { id: true, taskId: true } });
  await cancelRunsInTransaction(tx, runs, new Date());
  await tx.routine.updateMany({
    where: scope,
    data: { active: false, webhookEnabled: false, githubEnabled: false },
  });
  const pendingCloudAgents = await pendingAgents(tx, spaceIds);
  if (pendingCloudAgents.length)
    await tx.cloudAgent.updateMany({
      where: { id: { in: pendingCloudAgents.map((agent) => agent.id) } },
      data: { cancelRequested: true, version: { increment: 1 }, nextPollAt: new Date() },
    });
  const computers = await tx.computer.findMany({ where: scope, orderBy: { id: "asc" } });
  // A provisioner still owns the only copy of a not-yet-returned handle.
  // Retain its row until it persists the handle or compensates the launch.
  const provisioning = computers.some((computer) => computer.state === "booting");
  if (!provisioning) {
    await tx.computerExecutionLease.deleteMany({
      where: { computerId: { in: computers.map((computer) => computer.id) } },
    });
    await tx.computer.updateMany({
      where: scope,
      data: {
        state: "stopped",
        controlHolder: "none",
        controlLeaseId: null,
        controlLeaseExpiresAt: null,
        controlBotId: null,
        controlRunId: null,
        controlFence: { increment: 1 },
        controlUserId: null,
        screenUrl: null,
        screenGeneration: { increment: 1 },
      },
    });
  }
  return {
    runs,
    computers,
    provisioning,
    pendingCloudAgents,
    routines: await tx.routine.findMany({ where: scope, select: { id: true } }),
    bots: await tx.bot.findMany({
      where: scope,
      select: { id: true, userId: true, spaceId: true },
    }),
    artifacts: await tx.artifact.findMany({
      where: scope,
      select: { id: true, storageKey: true, spaceId: true },
    }),
    secrets: await tx.secret.findMany({
      where: scope,
      select: { id: true, ciphertext: true },
    }),
  };
}

export type ContentDeletionInventory = Awaited<ReturnType<typeof prepareContentDeletion>>;

/** Preserve all external-resource handles until the authorized inventory is fully cleaned. */
export async function removeContentDeletionResources(
  tx: Prisma.TransactionClient,
  spaceIds: string[],
  saved: ContentDeletionInventory,
) {
  const scope = { spaceId: { in: spaceIds } };
  const [computers, bots, artifacts, secrets, cloudAgents] = await Promise.all([
    tx.computer.findMany({ where: scope }),
    tx.bot.findMany({ where: scope, select: { id: true } }),
    tx.artifact.findMany({ where: scope, select: { id: true, storageKey: true } }),
    tx.secret.findMany({ where: scope, select: { id: true, ciphertext: true } }),
    pendingAgents(tx, spaceIds),
  ]);
  if (
    cloudAgents.length ||
    computers.some(
      (computer) =>
        computer.providerRef ||
        computer.state === "booting" ||
        !saved.computers.some((old) => old.id === computer.id && old.homeKey === computer.homeKey),
    ) ||
    bots.some((bot) => !saved.bots.some((old) => old.id === bot.id)) ||
    artifacts.some(
      (artifact) =>
        !saved.artifacts.some(
          (old) => old.id === artifact.id && old.storageKey === artifact.storageKey,
        ),
    ) ||
    secrets.some(
      (secret) =>
        !saved.secrets.some((old) => old.id === secret.id && old.ciphertext === secret.ciphertext),
    )
  )
    throw new SpaceDeletionInProgressError();
  await tx.cloudAgent.deleteMany({ where: scope });
  // This relation deliberately uses NO ACTION for individual bot removal. Whole-Space
  // teardown removes the groups too, so unlink their roster before removing bot rows.
  await tx.chatGroupMember.deleteMany({ where: { group: scope } });
  await tx.bot.deleteMany({ where: scope });
  await tx.computer.deleteMany({ where: scope });
}
