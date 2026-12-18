import { randomUUID } from "node:crypto";
import { deferred } from "@rakazo/core/test-async";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "./database/client.js";
import { asSystem, runAsSystem } from "./database/row-security.js";
import { IsolationError } from "./database/scope.js";
import {
  CannotDeleteLastOrganizationError,
  claimOrganizationForDeletion,
  deleteClaimedOrganization,
  listStalledOrganizationDeletions,
  organizationDeletionLandingSpace,
  releaseOrganizationDeletionClaim,
  SharedOrganizationError,
  setOrganizationDeletionLease,
} from "./spaces/organization-deletion.js";
import { createOrganizationForUser } from "./spaces/organizations.js";
import { SpaceDeletionInProgressError } from "./spaces/spaces.js";

const url = process.env.TASKILO_ORGANIZATION_DELETION_TEST_DATABASE_URL;
if (
  url &&
  (!["127.0.0.1", "localhost"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Deletion tests require a disposable local taskilo_* database");
describe.skipIf(!url)("organization deletion claims (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [];
  beforeAll(() => {
    db = createDb(url!, { encryptContent: false });
    system = asSystem(db.prisma, "organization deletion fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await system.organization.deleteMany({
      where: { members: { some: { userId: { in: users } } } },
    });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });
  async function fixture(count = 2) {
    const userId = randomUUID();
    users.push(userId);
    await system.user.create({
      data: {
        id: userId,
        name: "Deletion fixture",
        email: `${userId}@example.test`,
        emailVerified: false,
      },
    });
    const orgs = [];
    for (let i = 0; i < count; i++)
      orgs.push(
        await createOrganizationForUser(db.prisma, { userId, name: `Organization ${i + 1}` }),
      );
    return { userId, orgs };
  }
  async function expire(organizationId: string) {
    await system.space.updateMany({ where: { organizationId }, data: { deletingAt: new Date(0) } });
  }
  it("claims every Space and keeps all rows until finalization", async () => {
    const { userId, orgs } = await fixture();
    const org = orgs[0]!;
    const sibling = randomUUID();
    await system.space.create({
      data: { id: sibling, organizationId: org.id, name: "Sibling", createdByUserId: userId },
    });
    await system.spaceKey.create({
      data: {
        id: randomUUID(),
        spaceId: org.id,
        version: 1,
        masterKeyId: "synthetic-test-key",
        wrappedKey: "synthetic-test-wrapped-key",
      },
    });
    const claim = await claimOrganizationForDeletion(db.prisma, { userId, organizationId: org.id });
    expect(claim.fresh).toBe(true);
    expect(claim.spaceIds.sort()).toEqual([org.id, sibling].sort());
    expect(
      await system.space.count({
        where: {
          organizationId: org.id,
          deletionClaimId: claim.claimId,
          deletingAt: { not: null },
        },
      }),
    ).toBe(2);
    expect(await system.organization.count({ where: { id: org.id } })).toBe(1);
    expect(
      await setOrganizationDeletionLease(db.prisma, {
        organizationId: org.id,
        claimId: claim.claimId,
        at: new Date(),
      }),
    ).toBe(true);
    await expect(
      claimOrganizationForDeletion(db.prisma, { userId, organizationId: org.id }),
    ).rejects.toBeInstanceOf(SpaceDeletionInProgressError);
    await deleteClaimedOrganization(db.prisma, {
      userId,
      organizationId: org.id,
      claimId: claim.claimId,
    });
    expect(await system.spaceKey.count({ where: { spaceId: org.id } })).toBe(0);
    expect(await system.space.count({ where: { organizationId: org.id } })).toBe(0);
    expect(await system.organization.count({ where: { id: org.id } })).toBe(0);
    expect(await system.organization.count({ where: { id: orgs[1]!.id } })).toBe(1);
  });
  it("refuses a foreign owner and partial role tokens", async () => {
    const { userId, orgs } = await fixture();
    const other = await fixture();
    const organizationId = orgs[0]!.id;
    await expect(
      claimOrganizationForDeletion(db.prisma, { userId: other.userId, organizationId }),
    ).rejects.toBeInstanceOf(IsolationError);
    await system.member.update({
      where: { organizationId_userId: { organizationId, userId } },
      data: { role: "homeowner" },
    });
    await expect(
      claimOrganizationForDeletion(db.prisma, { userId, organizationId }),
    ).rejects.toBeInstanceOf(IsolationError);
    await system.member.update({
      where: { organizationId_userId: { organizationId, userId } },
      data: { role: "admin, owner" },
    });
    expect((await claimOrganizationForDeletion(db.prisma, { userId, organizationId })).fresh).toBe(
      true,
    );
  });
  it("refuses the last live owned organization", async () => {
    const { userId, orgs } = await fixture(1);
    await expect(
      claimOrganizationForDeletion(db.prisma, { userId, organizationId: orgs[0]!.id }),
    ).rejects.toBeInstanceOf(CannotDeleteLastOrganizationError);
    expect(
      await system.space.count({ where: { organizationId: orgs[0]!.id, deletingAt: null } }),
    ).toBe(1);
  });
  it("preserves default-Space joining and refuses any shared organization", async () => {
    const { userId, orgs } = await fixture();
    const other = await fixture(1);
    const organizationId = orgs[0]!.id;
    await system.member.create({
      data: {
        id: randomUUID(),
        organizationId,
        userId: other.userId,
        role: "member",
        createdAt: new Date(),
      },
    });
    expect(
      await system.spaceMember.findUnique({
        where: { spaceId_userId: { spaceId: organizationId, userId: other.userId } },
      }),
    ).toMatchObject({ role: "member" });
    await expect(
      claimOrganizationForDeletion(db.prisma, { userId, organizationId }),
    ).rejects.toBeInstanceOf(SharedOrganizationError);
  });
  it("serializes deletion of the last two organizations", async () => {
    const { userId, orgs } = await fixture();
    const results = await Promise.allSettled(
      orgs.map((org) =>
        claimOrganizationForDeletion(db.prisma, { userId, organizationId: org.id }),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected").map((r) => r.reason)).toEqual([
      expect.any(CannotDeleteLastOrganizationError),
    ]);
    expect(
      await system.space.count({
        where: { organizationId: { in: orgs.map((org) => org.id) }, deletingAt: null },
      }),
    ).toBe(1);
  });
  it("fences recovered claims from earlier workers and refuses expired renewal", async () => {
    const { userId, orgs } = await fixture();
    const organizationId = orgs[0]!.id;
    const old = await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    await expire(organizationId);
    expect(
      await setOrganizationDeletionLease(db.prisma, {
        organizationId,
        claimId: old.claimId,
        at: new Date(),
      }),
    ).toBe(false);
    expect(await listStalledOrganizationDeletions(db.prisma)).toContainEqual({
      id: organizationId,
      ownerId: userId,
    });
    const next = await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    expect(next.fresh).toBe(false);
    expect(next.claimId).not.toBe(old.claimId);
    expect(
      await setOrganizationDeletionLease(db.prisma, {
        organizationId,
        claimId: old.claimId,
        at: new Date(),
      }),
    ).toBe(false);
    expect(
      await releaseOrganizationDeletionClaim(db.prisma, {
        organizationId,
        claimId: old.claimId,
        fresh: true,
      }),
    ).toBe(false);
    expect(
      await releaseOrganizationDeletionClaim(db.prisma, {
        organizationId,
        claimId: next.claimId,
        fresh: false,
      }),
    ).toBe(false);
    await expect(
      deleteClaimedOrganization(db.prisma, { userId, organizationId, claimId: old.claimId }),
    ).rejects.toBeInstanceOf(SpaceDeletionInProgressError);
    expect(await system.space.findUnique({ where: { id: organizationId } })).toMatchObject({
      deletionClaimId: next.claimId,
    });
    await deleteClaimedOrganization(db.prisma, { userId, organizationId, claimId: next.claimId });
  });
  it("releases only an untouched fresh claim", async () => {
    const { userId, orgs } = await fixture();
    const organizationId = orgs[0]!.id;
    const claim = await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    expect(
      await releaseOrganizationDeletionClaim(db.prisma, {
        organizationId,
        claimId: claim.claimId,
        fresh: true,
      }),
    ).toBe(true);
    expect(await system.space.findUnique({ where: { id: organizationId } })).toMatchObject({
      deletingAt: null,
      deletionClaimId: null,
    });
  });
  it("blocks late members, role changes and new Spaces even on an expired claim", async () => {
    const { userId, orgs } = await fixture();
    const other = await fixture(1);
    const organizationId = orgs[0]!.id;
    await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    await expire(organizationId);
    await expect(
      system.member.create({
        data: {
          id: randomUUID(),
          organizationId,
          userId: other.userId,
          role: "member",
          createdAt: new Date(),
        },
      }),
    ).rejects.toThrow();
    await expect(
      system.member.update({
        where: { organizationId_userId: { organizationId, userId } },
        data: { role: "member" },
      }),
    ).rejects.toThrow();
    await expect(
      system.space.create({ data: { id: randomUUID(), organizationId, name: "Too late" } }),
    ).rejects.toThrow();
    expect(await system.member.count({ where: { organizationId } })).toBe(1);
    expect(await system.space.count({ where: { organizationId } })).toBe(1);
  });
  it("includes a sibling creation that wins the organization lock first", async () => {
    const { userId, orgs } = await fixture();
    const organizationId = orgs[0]!.id;
    const sibling = randomUUID();
    let entered!: () => void, release!: () => void;
    const readyDeferred = deferred<void>();
    entered = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const gateDeferred = deferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const creating = runAsSystem("test organization lock ordering", () =>
      db.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`organization-spaces:${organizationId}`}, 0))::text`;
        entered();
        await gate;
        await tx.space.create({
          data: { id: sibling, organizationId, name: "Concurrent sibling" },
        });
      }),
    );
    await ready;
    const claiming = claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    release();
    await creating;
    expect((await claiming).spaceIds).toContain(sibling);
  });
  it("retains the claim until every computer has been torn down", async () => {
    const { userId, orgs } = await fixture();
    const organizationId = orgs[0]!.id;
    const computer = await system.computer.create({
      data: {
        spaceId: organizationId,
        userId,
        scopeKey: randomUUID(),
        homeKey: randomUUID(),
        kind: "fake",
        providerRef: "synthetic-live-handle",
      },
    });
    const claim = await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    await expect(
      deleteClaimedOrganization(db.prisma, { userId, organizationId, claimId: claim.claimId }),
    ).rejects.toBeInstanceOf(SpaceDeletionInProgressError);
    expect(await system.computer.findUnique({ where: { id: computer.id } })).toMatchObject({
      providerRef: "synthetic-live-handle",
    });
    await system.computer.delete({ where: { id: computer.id } });
    await deleteClaimedOrganization(db.prisma, { userId, organizationId, claimId: claim.claimId });
  });
  it("rejects an insertion through a Serializable snapshot from before the claim", async () => {
    const { userId, orgs } = await fixture();
    const organizationId = orgs[0]!.id;
    let entered!: () => void, release!: () => void;
    const readyDeferred = deferred<void>();
    entered = readyDeferred.resolve;
    const ready = readyDeferred.promise;
    const gateDeferred = deferred<void>();
    release = gateDeferred.resolve;
    const gate = gateDeferred.promise;
    const creating = runAsSystem("test stale organization snapshot", () =>
      db.prisma.$transaction(
        async (tx) => {
          await tx.space.count({ where: { organizationId } });
          entered();
          await gate;
          return tx.space.create({
            data: { id: randomUUID(), organizationId, name: "Stale insertion" },
          });
        },
        { isolationLevel: "Serializable" },
      ),
    );
    // Attach rejection handling before releasing the transaction barrier.
    const outcome = creating.then(
      () => "inserted",
      () => "refused",
    );
    await ready;
    const claim = await claimOrganizationForDeletion(db.prisma, { userId, organizationId });
    release();
    expect(await outcome).toBe("refused");
    expect(claim.spaceIds).toEqual([organizationId]);
  });
  it("chooses only live accessible fallback Spaces with exact owner roles", async () => {
    const { userId, orgs } = await fixture();
    const foreign = await fixture();
    const [removed, remaining] = orgs;
    await claimOrganizationForDeletion(db.prisma, { userId, organizationId: removed!.id });
    const where = { organizationId_userId: { organizationId: remaining!.id, userId } };
    await system.member.update({ where, data: { role: "homeowner" } });
    await expect(
      organizationDeletionLandingSpace(db.prisma, { userId, preferredSpaceId: removed!.id }),
    ).rejects.toBeInstanceOf(IsolationError);
    await system.member.update({ where, data: { role: "admin, owner" } });
    expect(
      await organizationDeletionLandingSpace(db.prisma, {
        userId,
        preferredSpaceId: foreign.orgs[0]!.id,
      }),
    ).toBe(remaining!.id);
    expect(
      await organizationDeletionLandingSpace(db.prisma, { userId, preferredSpaceId: removed!.id }),
    ).toBe(remaining!.id);
    await expire(removed!.id);
    expect(
      await organizationDeletionLandingSpace(db.prisma, { userId, preferredSpaceId: removed!.id }),
    ).toBe(remaining!.id);
  });
});
