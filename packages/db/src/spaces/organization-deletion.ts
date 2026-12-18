import { randomUUID } from "node:crypto";
import { prepareContentDeletion, removeContentDeletionResources } from "../content-deletion.js";
import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { IsolationError } from "../database/scope.js";
import { withTransactionRetry } from "../database/transaction-retry.js";
import { SPACE_DELETION_CLAIM_TIMEOUT_MS, SpaceDeletionInProgressError } from "./spaces.js";

const PREFIX = "organization-deletion:";
export class CannotDeleteLastOrganizationError extends Error {
  constructor() {
    super("Your only organization cannot be deleted");
    this.name = "CannotDeleteLastOrganizationError";
  }
}
export class SharedOrganizationError extends Error {
  constructor() {
    super("An organization with other members cannot be deleted");
    this.name = "SharedOrganizationError";
  }
}
function owns(role: string) {
  return role.split(",").some((part) => part.trim() === "owner");
}
/** Preserve a live selection, otherwise land in an accessible exactly-owned Space. */
export function organizationDeletionLandingSpace(
  prisma: PrismaClient,
  input: { userId: string; preferredSpaceId?: string | null },
): Promise<string> {
  return runAsSystem("choose a remaining organization Space for its member", async () => {
    const memberships = await prisma.spaceMember.findMany({
      where: {
        userId: input.userId,
        space: {
          deletingAt: null,
          organization: { spaces: { none: { deletionClaimId: { startsWith: PREFIX } } } },
        },
      },
      orderBy: [{ space: { isDefault: "desc" } }, { createdAt: "asc" }, { id: "asc" }],
      select: { spaceId: true, member: { select: { role: true } } },
    });
    const preferred = memberships.find(
      (membership) => membership.spaceId === input.preferredSpaceId,
    );
    const target = preferred ?? memberships.find((membership) => owns(membership.member.role));
    if (!target) throw new IsolationError();
    return target.spaceId;
  });
}

async function lockUser(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`organizations:${userId}`}, 0))::text AS "lock"`,
  );
}
/** Also used by the insertion guards in the migration. Always acquire before Space locks. */
export async function lockOrganizationSpaces(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`organization-spaces:${organizationId}`}, 0))::text AS "lock"`,
  );
  const spaces = await tx.space.findMany({
    where: { organizationId },
    orderBy: { id: "asc" },
    select: { id: true, deletingAt: true, deletionClaimId: true },
  });
  for (const space of spaces)
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${space.id}, 0))::text AS "lock"`,
    );
  // Re-read after acquiring the lifecycle locks: an empty-Space deletion may have won first.
  return tx.space.findMany({
    where: { organizationId },
    orderBy: { id: "asc" },
    select: { id: true, deletingAt: true, deletionClaimId: true },
  });
}
async function assertOwner(
  tx: Prisma.TransactionClient,
  input: { userId: string; organizationId: string },
) {
  const members = await tx.member.findMany({
    where: { organizationId: input.organizationId },
    select: { userId: true, role: true },
  });
  if (!members.some((member) => member.userId === input.userId && owns(member.role)))
    throw new IsolationError();
  if (members.some((member) => member.userId !== input.userId)) throw new SharedOrganizationError();
  const otherOwned = await tx.member.findMany({
    where: {
      userId: input.userId,
      organizationId: { not: input.organizationId },
      organization: {
        spaces: { some: { deletingAt: null }, none: { deletionClaimId: { startsWith: PREFIX } } },
      },
    },
    select: { role: true },
  });
  if (!otherOwned.some((member) => owns(member.role)))
    throw new CannotDeleteLastOrganizationError();
}
export type OrganizationDeletionClaim = { claimId: string; spaceIds: string[]; fresh: boolean };
/** Claim all Spaces atomically. No Space row leaves until the final organization cascade. */
export function claimOrganizationForDeletion(
  prisma: PrismaClient,
  input: { userId: string; organizationId: string },
): Promise<OrganizationDeletionClaim> {
  return runAsSystem("claim an exclusively owned organization for deletion", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        await lockUser(tx, input.userId);
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        await assertOwner(tx, input);
        if (!spaces.length) throw new SpaceDeletionInProgressError();
        const cutoff = Date.now() - SPACE_DELETION_CLAIM_TIMEOUT_MS;
        if (spaces.some((space) => space.deletingAt && space.deletingAt.getTime() >= cutoff))
          throw new SpaceDeletionInProgressError();
        const fresh = spaces.every((space) => !space.deletingAt && !space.deletionClaimId);
        const claimId = `${PREFIX}${input.organizationId}:${randomUUID()}`;
        await tx.space.updateMany({
          where: { organizationId: input.organizationId },
          data: { deletingAt: new Date(), deletionClaimId: claimId },
        });
        return { claimId, spaceIds: spaces.map((space) => space.id), fresh };
      }),
    ),
  );
}
type ClaimInput = { organizationId: string; claimId: string };
function holds(spaces: Awaited<ReturnType<typeof lockOrganizationSpaces>>, claimId: string) {
  return (
    spaces.length > 0 &&
    spaces.every(
      (space) =>
        space.deletionClaimId === claimId &&
        space.deletingAt &&
        space.deletingAt.getTime() >= Date.now() - SPACE_DELETION_CLAIM_TIMEOUT_MS,
    )
  );
}

/** Stop local admission and retain the inventory needed to retry external cleanup. */
export function prepareClaimedOrganizationDeletion(prisma: PrismaClient, input: ClaimInput) {
  return runAsSystem("quiesce a claimed organization before external cleanup", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        if (!holds(spaces, input.claimId)) throw new SpaceDeletionInProgressError();
        return prepareContentDeletion(
          tx,
          spaces.map((space) => space.id),
        );
      }),
    ),
  );
}

export type OrganizationDeletionInventory = Awaited<
  ReturnType<typeof prepareClaimedOrganizationDeletion>
>;

/** Clear only the handle destroyed by this still-current generation. */
export function clearClaimedOrganizationComputer(
  prisma: PrismaClient,
  input: ClaimInput & { computerId: string; providerRef: string },
) {
  return runAsSystem("clear a destroyed claimed organization computer", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        if (!holds(spaces, input.claimId)) throw new SpaceDeletionInProgressError();
        const changed = await tx.computer.updateMany({
          where: {
            id: input.computerId,
            providerRef: input.providerRef,
            spaceId: { in: spaces.map((space) => space.id) },
          },
          data: { providerRef: null, state: "stopped" },
        });
        if (changed.count !== 1) throw new SpaceDeletionInProgressError();
      }),
    ),
  );
}

/** Rows listing files survive until cleanup succeeds; a changed inventory must be retried. */
export function removeClaimedOrganizationResources(
  prisma: PrismaClient,
  input: ClaimInput & { inventory: OrganizationDeletionInventory },
) {
  return runAsSystem("remove externally cleaned organization resources", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        if (!holds(spaces, input.claimId)) throw new SpaceDeletionInProgressError();
        await removeContentDeletionResources(
          tx,
          spaces.map((space) => space.id),
          input.inventory,
        );
      }),
    ),
  );
}
/** Renewal and expiry are generation-fenced; an expired worker cannot revive its lease. */
export function setOrganizationDeletionLease(
  prisma: PrismaClient,
  input: ClaimInput & { at: Date },
): Promise<boolean> {
  return runAsSystem("renew or expire an organization deletion claim", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        if (!holds(spaces, input.claimId)) return false;
        await tx.space.updateMany({
          where: { organizationId: input.organizationId, deletionClaimId: input.claimId },
          data: { deletingAt: input.at },
        });
        return true;
      }),
    ),
  );
}
/** Only a fresh attempt that has not started teardown may release its claim. */
export function releaseOrganizationDeletionClaim(
  prisma: PrismaClient,
  input: ClaimInput & { fresh: boolean },
): Promise<boolean> {
  if (!input.fresh) return Promise.resolve(false);
  return runAsSystem("release an untouched fresh organization deletion claim", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        if (!holds(spaces, input.claimId)) return false;
        await tx.space.updateMany({
          where: { organizationId: input.organizationId, deletionClaimId: input.claimId },
          data: { deletingAt: null, deletionClaimId: null },
        });
        return true;
      }),
    ),
  );
}
/** Call only after strict external teardown. Require bot/computer rows gone before the cascade. */
export function deleteClaimedOrganization(
  prisma: PrismaClient,
  input: ClaimInput & { userId: string },
): Promise<void> {
  return runAsSystem("finish an exclusively owned organization deletion", () =>
    withTransactionRetry(() =>
      prisma.$transaction(async (tx) => {
        await lockUser(tx, input.userId);
        const spaces = await lockOrganizationSpaces(tx, input.organizationId);
        await assertOwner(tx, input);
        if (!holds(spaces, input.claimId)) throw new SpaceDeletionInProgressError();
        const scope = { spaceId: { in: spaces.map((space) => space.id) } };
        if ((await tx.bot.count({ where: scope })) || (await tx.computer.count({ where: scope })))
          throw new SpaceDeletionInProgressError();
        const deleted = await tx.organization.deleteMany({
          where: {
            id: input.organizationId,
            spaces: { every: { deletionClaimId: input.claimId } },
          },
        });
        if (deleted.count !== 1) throw new SpaceDeletionInProgressError();
      }),
    ),
  );
}
/** Recovery only returns expired organization claims and an actual owner token. */
export function listStalledOrganizationDeletions(
  prisma: PrismaClient,
): Promise<{ id: string; ownerId: string }[]> {
  return runAsSystem("find expired organization deletion claims for recovery", async () => {
    const rows = await prisma.space.findMany({
      where: {
        deletionClaimId: { startsWith: PREFIX },
        deletingAt: { lt: new Date(Date.now() - SPACE_DELETION_CLAIM_TIMEOUT_MS) },
      },
      distinct: ["organizationId"],
      select: {
        organizationId: true,
        organization: { select: { members: { select: { userId: true, role: true } } } },
      },
    });
    return rows.flatMap((row) => {
      const owner = row.organization.members.find((member) => owns(member.role));
      return owner ? [{ id: row.organizationId, ownerId: owner.userId }] : [];
    });
  });
}
