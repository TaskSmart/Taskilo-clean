import type {
  AdapterContext,
  AgentHomeStore,
  ArtifactStore,
  JobPublisher,
  SandboxProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import { cloudAgentPollJob, routineJobKey, runJobKey } from "@rakazo/adapter-kit";
import { removeAgentHome, removePiBotSessions, toComputerRef } from "@rakazo/adapters";
import { requestDeadline } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  claimedClaimOrganizationForDeletion as claimOrganizationForDeletion,
  clearClaimedOrganizationComputer,
  deleteClaimedOrganization,
  claimedListStalledOrganizationDeletions as listStalledOrganizationDeletions,
  prepareClaimedOrganizationDeletion,
  recordAuditEvent,
  claimedReleaseOrganizationDeletionClaim as releaseOrganizationDeletionClaim,
  removeClaimedOrganizationResources,
  runAsSystem,
  SPACE_DELETION_CLAIM_TIMEOUT_MS,
  SpaceDeletionInProgressError,
  claimedSetOrganizationDeletionLease as setOrganizationDeletionLease,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { BillingService } from "./billing/billing.js";

export interface OrganizationDeletionDeps {
  prisma: PrismaClient;
  sandbox: SandboxProvider;
  home: AgentHomeStore;
  jobs: JobPublisher;
  artifacts: ArtifactStore;
  secrets: SecretStore;
  dataDir: string;
  billing?: Pick<BillingService, "cancelOrganizationSubscriptions">;
}

const TIMEOUT_MS = 15 * 60_000;
const RENEW_MS = SPACE_DELETION_CLAIM_TIMEOUT_MS / 5;

/** All durable inventory survives failures until its external resources are removed. */
export function deleteOrganization(
  deps: OrganizationDeletionDeps,
  userId: string,
  organizationId: string,
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<void> {
  return runAsSystem("delete an exclusively owned organization with strict cleanup", async () => {
    options.signal?.throwIfAborted();
    const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIMEOUT_MS)
      throw new Error("Invalid organization deletion deadline");
    const started = Date.now();
    const claim = await claimOrganizationForDeletion(deps.prisma, { userId, organizationId });
    const input = { organizationId, claimId: claim.claimId };
    const lease = new AbortController();
    const deadline = requestDeadline(
      timeoutMs,
      "Organization deletion timed out",
      options.signal ? AbortSignal.any([options.signal, lease.signal]) : lease.signal,
    );
    let expiry: ReturnType<typeof setTimeout>;
    const keepLease = (at: number) => {
      clearTimeout(expiry);
      expiry = setTimeout(
        () => lease.abort(new SpaceDeletionInProgressError()),
        Math.max(0, at + SPACE_DELETION_CLAIM_TIMEOUT_MS - RENEW_MS - Date.now()),
      );
      expiry.unref();
    };
    keepLease(started);
    let renewing: Promise<void> | undefined;
    const renew = () =>
      (renewing ??= (async () => {
        deadline.signal.throwIfAborted();
        // A delayed query must not extend the claim from its completion time.
        const at = new Date();
        if (!(await setOrganizationDeletionLease(deps.prisma, { ...input, at }))) {
          lease.abort(new SpaceDeletionInProgressError());
          throw new SpaceDeletionInProgressError();
        }
        if (!deadline.signal.aborted) keepLease(at.getTime());
      })().finally(() => {
        renewing = undefined;
      }));
    const renewal = setInterval(() => {
      if (!deadline.signal.aborted)
        void renew().catch((error) =>
          getLogger().error("organization deletion claim renewal failed", error),
        );
    }, RENEW_MS);
    renewal.unref();
    const assertClaim = async () => {
      deadline.signal.throwIfAborted();
      await renew();
      deadline.signal.throwIfAborted();
    };
    const step = async <T>(work: () => Promise<T>): Promise<T> => {
      await assertClaim();
      const value = await work();
      await assertClaim();
      return value;
    };
    const context = (spaceId: string, botId?: string): AdapterContext => ({
      operationId: `organization-delete:${organizationId}`,
      traceId: claim.claimId,
      userId,
      spaceId,
      ...(botId ? { botId } : {}),
      signal: deadline.signal,
    });
    let destructive = false;
    const work = async () => {
      if (
        !deps.billing &&
        (await step(() =>
          deps.prisma.billingAccount.findUnique({
            where: { organizationId },
            select: { organizationId: true },
          }),
        ))
      )
        throw new Error("Billing must be available before this organization can be deleted");
      await step(
        () => deps.billing?.cancelOrganizationSubscriptions(organizationId) ?? Promise.resolve(),
      );
      destructive = true;
      const inventory = await step(() => prepareClaimedOrganizationDeletion(deps.prisma, input));
      for (const run of inventory.runs) {
        await step(() => deps.jobs.cancel(runJobKey(run.id)));
        await step(() => deps.jobs.cancel(`routine.retry:${run.id}`));
      }
      for (const routine of inventory.routines)
        await step(() => deps.jobs.cancel(routineJobKey(routine.id)));
      for (const agent of inventory.pendingCloudAgents)
        await step(() => deps.jobs.enqueue(cloudAgentPollJob({ agentId: agent.id })));
      if (inventory.pendingCloudAgents.length || inventory.provisioning)
        throw new Error(
          "Organization provider operations are still stopping; deletion will resume",
        );
      // Destroy every provider before clearing local homes or removing any bot row.
      for (const computer of inventory.computers) {
        if (!computer.providerRef) continue;
        await step(() =>
          deps.sandbox.destroy(
            toComputerRef(computer),
            context(computer.spaceId, computer.homeKey),
          ),
        );
        await step(() =>
          clearClaimedOrganizationComputer(deps.prisma, {
            ...input,
            computerId: computer.id,
            providerRef: computer.providerRef!,
          }),
        );
      }
      for (const artifact of inventory.artifacts)
        await step(() => deps.artifacts.remove(artifact.storageKey, context(artifact.spaceId)));
      for (const computer of inventory.computers)
        await step(() => removeAgentHome(deps.home, computer.homeKey));
      for (const bot of inventory.bots)
        await step(() => removePiBotSessions(deps.dataDir, bot.userId, bot.id));
      for (const secret of inventory.secrets)
        await step(() =>
          deps.secrets.delete(secret.ciphertext, { recordId: secret.id, signal: deadline.signal }),
        );
      await step(() => removeClaimedOrganizationResources(deps.prisma, { ...input, inventory }));
      await assertClaim();
      await deleteClaimedOrganization(deps.prisma, { ...input, userId });
      await recordAuditEvent({
        action: "organization.deleted",
        actor: { type: "user", id: userId },
        organizationId,
        target: { type: "organization", id: organizationId },
      });
    };
    try {
      await untilAborted(work(), deadline.signal);
    } catch (error) {
      clearInterval(renewal);
      if (!deadline.signal.aborted) {
        await renewing;
        if (claim.fresh && !destructive)
          await releaseOrganizationDeletionClaim(deps.prisma, { ...input, fresh: true });
        else await setOrganizationDeletionLease(deps.prisma, { ...input, at: new Date(0) });
      }
      throw error;
    } finally {
      clearInterval(renewal);
      clearTimeout(expiry!);
      lease.abort(new Error("Organization deletion attempt finished"));
      deadline.dispose();
    }
  });
}

async function untilAborted<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/** Multiple API instances may sweep; the database claim admits only one attempt. */
export async function finishStalledOrganizationDeletions(
  deps: OrganizationDeletionDeps,
  signal: AbortSignal,
) {
  const stalled = await listStalledOrganizationDeletions(deps.prisma);
  const remaining = stalled[Symbol.iterator]();
  const finish = async () => {
    for (let next = remaining.next(); !next.done && !signal.aborted; next = remaining.next()) {
      const { id, ownerId } = next.value;
      try {
        await deleteOrganization(deps, ownerId, id, { signal });
      } catch (error) {
        if (!signal.aborted) getLogger().error("organization deletion recovery failed", error);
      }
    }
  };
  await Promise.all([finish(), finish()]);
}
