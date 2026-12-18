import { randomUUID } from "node:crypto";

import { ClientError, displayName } from "@rakazo/core";

import { GUEST_ROLE, isOwnerRole, ownedOrganizationId } from "../billing/billing.js";

import type { PrismaClient } from "../database/client.js";

import { Prisma } from "../database/client.js";

import { IsolationError } from "../database/scope.js";

import { withTransactionRetry } from "../database/transaction-retry.js";

/** Per member, per organization: one person cannot fan out unbounded boundaries. */
export const MAX_SPACES_PER_MEMBER = 32;

export class SpaceLimitError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "Space limit reached");
    this.name = "SpaceLimitError";
  }
}

export class InvalidSpaceNameError extends ClientError {
  constructor() {
    super("BAD_REQUEST", "Space name must be readable and between 1 and 60 characters");
    this.name = "InvalidSpaceNameError";
  }
}

export class SpaceDeletionInProgressError extends ClientError {
  constructor() {
    super("CONFLICT", "Space deletion is already in progress");
    this.name = "SpaceDeletionInProgressError";
  }
}

type SpaceClient = Pick<
  PrismaClient,
  "space" | "spaceMember" | "memoryDocument" | "notificationPreference" | "bot" | "chatGroup"
>;

interface CreateSpaceInput {
  spaceId: string;
  spaceMembershipId: string;
  organizationId: string;
  userId: string;
  name: string;
  createdAt: Date;
}

async function createSpace(prisma: SpaceClient, input: CreateSpaceInput): Promise<void> {
  await prisma.space.create({
    data: {
      id: input.spaceId,
      organizationId: input.organizationId,
      name: input.name,
      createdByUserId: input.userId,
      createdAt: input.createdAt,
    },
  });
  await prisma.spaceMember.create({
    data: {
      id: input.spaceMembershipId,
      spaceId: input.spaceId,
      organizationId: input.organizationId,
      userId: input.userId,
      role: "owner",
      createdAt: input.createdAt,
    },
  });
}

async function createSpaceDefaults(
  prisma: SpaceClient,
  input: { spaceId: string; userId: string; memoryContent: string },
): Promise<void> {
  await prisma.memoryDocument.create({
    data: {
      spaceId: input.spaceId,
      userId: input.userId,
      scope: "user",
      path: "MEMORY.md",
      content: input.memoryContent,
    },
  });
  await prisma.notificationPreference.create({
    data: {
      spaceId: input.spaceId,
      userId: input.userId,
    },
  });
}

/** A new Space only `userId` belongs to, in an organization they are a member of. */
export async function createOwnSpace(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; userId: string; name: string },
): Promise<string> {
  const spaceId = randomUUID();
  await createSpace(tx, {
    ...input,
    spaceId,
    spaceMembershipId: randomUUID(),
    createdAt: new Date(),
  });
  await createSpaceDefaults(tx, {
    spaceId,
    userId: input.userId,
    memoryContent: "# Space memory\n\n",
  });
  return spaceId;
}

export function normalizeSpaceName(name: string): string {
  const trimmed = name.trim();
  if (!displayName(trimmed, "") || trimmed.length > 60) throw new InvalidSpaceNameError();
  return trimmed;
}

/** Create a sibling privacy boundary in the active organization, or the member's own one from a shared Space. */
export async function createSpaceForMember(
  prisma: PrismaClient,
  input: {
    currentSpaceId: string;
    userId: string;
    name: string;
  },
): Promise<{ id: string; name: string }> {
  const name = normalizeSpaceName(input.name);
  const spaceId = randomUUID();
  const spaceMembershipId = randomUUID();
  const createdAt = new Date();

  await withTransactionRetry(() =>
    prisma.$transaction(
      async (tx) => {
        // From a Space someone shared, a new Space goes in the person's own organization.
        const organizationId = await homeOrganizationId(tx, {
          userId: input.userId,
          spaceId: input.currentSpaceId,
        });
        await lockOrganizationSpaces(tx, organizationId);
        const deleting = await tx.space.count({
          where: {
            organizationId,
            isDefault: true,
            deletingAt: { not: null },
          },
        });
        if (deleting > 0) throw new SpaceDeletionInProgressError();
        const count = await tx.spaceMember.count({
          where: { userId: input.userId, organizationId },
        });
        if (count >= MAX_SPACES_PER_MEMBER) throw new SpaceLimitError();
        await createSpace(tx, {
          spaceId,
          spaceMembershipId,
          organizationId,
          userId: input.userId,
          name,
          createdAt,
        });
        await createSpaceDefaults(tx, {
          spaceId,
          userId: input.userId,
          memoryContent: "# Space memory\n\n",
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ),
  );

  return { id: spaceId, name };
}

/**
 * The organization whose Spaces a person sees around this one: its own, unless they are a guest
 * there, in which case their oldest own organization.
 */
export async function homeOrganizationId(
  db: Pick<PrismaClient, "spaceMember" | "member">,
  actor: { userId: string; spaceId: string },
): Promise<string> {
  const membership = await db.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
    select: { organizationId: true, member: { select: { role: true } } },
  });
  if (!membership) throw new IsolationError();
  return membership.member.role === GUEST_ROLE
    ? ownedOrganizationId(db, actor.userId)
    : membership.organizationId;
}

/**
 * The Space a member lands in after leaving or deleting one: their own default
 * Space first, then the oldest they own, then the oldest they belong to.
 */
export async function fallbackSpaceForMember(
  db: Pick<PrismaClient, "spaceMember">,
  userId: string,
  exceptSpaceId?: string,
): Promise<string | null> {
  const memberships = await db.spaceMember.findMany({
    where: {
      userId,
      space: { deletingAt: null },
      ...(exceptSpaceId ? { spaceId: { not: exceptSpaceId } } : {}),
    },
    select: { spaceId: true, role: true, space: { select: { isDefault: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const owned = memberships.filter((membership) => isOwnerRole(membership.role));
  const fallback =
    owned.find((membership) => membership.space.isDefault) ?? owned[0] ?? memberships[0];
  return fallback?.spaceId ?? null;
}

/** Serialize content creation with the empty-space deletion claim. */
export async function lockSpaceForContentCreation(
  tx: Prisma.TransactionClient,
  input: { spaceId: string; userId: string },
): Promise<{ organizationId: string }> {
  await tx.$queryRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${input.spaceId}, 0))::text AS "lock"
  `);
  const membership = await tx.spaceMember.findUnique({
    where: { spaceId_userId: { spaceId: input.spaceId, userId: input.userId } },
    select: {
      organizationId: true,
      space: { select: { deletingAt: true } },
    },
  });
  if (!membership) throw new IsolationError();
  if (membership.space.deletingAt) throw new SpaceDeletionInProgressError();
  return { organizationId: membership.organizationId };
}

/**
 * Whether a Space takes new work: a run, a retry, maintenance. One being deleted takes none; its
 * work resumes if the deletion is called off. Holds the Space's lock shared until the transaction
 * ends, so a deletion claim, which takes it exclusively, either committed first and is seen here
 * or waits for this work. Call it in a read-committed transaction before locking thread, run or
 * computer rows, which deleting the Space locks after this lock.
 */
export async function spaceTakesWork(
  tx: Prisma.TransactionClient,
  spaceId: string,
): Promise<boolean> {
  await tx.$queryRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock_shared(hashtextextended(${spaceId}, 0))::text AS "lock"
  `);
  const space = await tx.space.findUnique({ where: { id: spaceId }, select: { deletingAt: true } });
  return !space?.deletingAt;
}

/** Serializes creating a Space in an organization with claiming the organization for deletion. */
export async function lockOrganizationSpaces(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`organization-spaces:${organizationId}`}, 0))::text AS "lock"
  `);
}
