import { randomUUID } from "node:crypto";
import { BillingEmulator } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import {
  asSystem,
  checkoutLeaseHeld,
  claimCheckoutLease,
  claimOrganizationForDeletion,
  createDb,
  createOrganizationForUser,
  releaseCheckoutLease,
  renewCheckoutLease,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBillingService } from "./billing/billing.js";
import { withCheckoutLease } from "./billing-lease.js";

const url = process.env.TASKILO_BILLING_COORDINATION_TEST_DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !new URL(url).pathname.startsWith("/taskilo_"))
)
  throw new Error("Billing coordination requires a disposable local taskilo_* database");
describe.skipIf(!url)("billing checkout/cancellation coordination (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>, peer: ReturnType<typeof createDb>;
  let system: ReturnType<typeof createDb>["prisma"];
  const users: string[] = [];
  beforeAll(() => {
    db = createDb(url!, { encryptContent: false });
    peer = createDb(url!, { encryptContent: false });
    system = asSystem(db.prisma, "billing coordination fixture");
  });
  afterAll(async () => {
    if (!db) return;
    await system.organization.deleteMany({
      where: { members: { some: { userId: { in: users } } } },
    });
    await system.user.deleteMany({ where: { id: { in: users } } });
    await Promise.all([db.prisma.$disconnect(), peer.prisma.$disconnect()]);
    await Promise.all([db.pool.end(), peer.pool.end()]);
  });
  async function fixture() {
    const userId = randomUUID();
    users.push(userId);
    await system.user.create({
      data: {
        id: userId,
        name: "Billing fixture",
        email: `${userId}@example.test`,
        emailVerified: false,
      },
    });
    const org = await createOrganizationForUser(db.prisma, {
      userId,
      name: "Billing organization",
    });
    await createOrganizationForUser(db.prisma, { userId, name: "Remaining organization" });
    const provider = new BillingEmulator();
    provider.createCustomer = async (input) => {
      const customerId = `cus_fixture_${randomUUID()}`;
      provider.customers.set(customerId, { ...input });
      return { customerId };
    };
    const { customerId } = await provider.createCustomer({
      email: `${userId}@example.test`,
      organizationId: org.id,
    });
    await system.billingAccount.create({ data: { organizationId: org.id, customerId } });
    const actor: Actor = {
      userId,
      spaceId: org.id,
      email: `${userId}@example.test`,
      isDeploymentOwner: false,
    };
    const billing = createBillingService({
      prisma: db.prisma,
      provider,
      webOrigin: "https://app.example.test",
    });
    return { userId, org, customerId, provider, actor, billing };
  }
  it("allows only one holder across independent clients", async () => {
    const { org } = await fixture();
    const leases = await Promise.all([
      claimCheckoutLease(db.prisma, org.id, 120_000),
      claimCheckoutLease(peer.prisma, org.id, 120_000),
    ]);
    expect(leases.filter(Boolean)).toHaveLength(1);
    const lease = leases.find(Boolean)!;
    expect(await checkoutLeaseHeld(peer.prisma, org.id, lease)).toBe(true);
    await releaseCheckoutLease(db.prisma, org.id, lease);
    expect(await claimCheckoutLease(peer.prisma, org.id, 120_000)).toBeTruthy();
  });
  it("uses database time and refuses expired renewal or stale release", async () => {
    const { org } = await fixture();
    const skew = vi.spyOn(Date, "now").mockReturnValue(0);
    const old = await claimCheckoutLease(db.prisma, org.id, 120_000);
    skew.mockRestore();
    expect(old).toBeTruthy();
    expect(await checkoutLeaseHeld(db.prisma, org.id, old!)).toBe(true);
    expect(await renewCheckoutLease(peer.prisma, org.id, old!, 120_000)).toBe(true);
    await system.billingAccount.update({
      where: { organizationId: org.id },
      data: { checkoutLeaseExpiresAt: new Date(0) },
    });
    expect(await checkoutLeaseHeld(db.prisma, org.id, old!)).toBe(false);
    expect(await renewCheckoutLease(db.prisma, org.id, old!, 120_000)).toBe(false);
    const next = await claimCheckoutLease(peer.prisma, org.id, 120_000);
    expect(next).not.toBe(old);
    await releaseCheckoutLease(db.prisma, org.id, old!);
    expect(await checkoutLeaseHeld(peer.prisma, org.id, next!)).toBe(true);
  });
  it("never releases another organization's generation", async () => {
    const one = await fixture(),
      two = await fixture();
    const lease = await claimCheckoutLease(db.prisma, one.org.id, 120_000);
    await releaseCheckoutLease(peer.prisma, two.org.id, lease!);
    expect(await renewCheckoutLease(peer.prisma, two.org.id, lease!, 120_000)).toBe(false);
    expect(await checkoutLeaseHeld(db.prisma, one.org.id, lease!)).toBe(true);
  });
  it("refuses missing accounts immediately without invoking provider work", async () => {
    const work = vi.fn();
    await expect(withCheckoutLease(db.prisma, randomUUID(), work)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(work).not.toHaveBeenCalled();
  });
  it("cancels only the requested organization and expires its pending checkout", async () => {
    const one = await fixture(),
      two = await fixture();
    await runAsTenant(one.actor, () => one.billing.checkout(one.actor));
    await runAsTenant(two.actor, () => two.billing.checkout(two.actor));
    await one.billing.cancelOrganizationSubscriptions(one.org.id);
    expect(() => one.provider.completeCheckout(one.customerId)).toThrow(/checkout/);
    expect(two.provider.completeCheckout(two.customerId)).toBeTruthy();
  });
  it("waits for an opening checkout before cancellation and refuses its deletion-stale URL", async () => {
    const f = await fixture();
    const events: string[] = [];
    let entered!: () => void, release!: () => void;
    const releaseGate = deferred();
    release = releaseGate.resolve;
    const enteredGate = deferred();
    entered = enteredGate.resolve;
    const ready = enteredGate.promise,
      gate = releaseGate.promise;
    const create = f.provider.createCheckout.bind(f.provider);
    f.provider.createCheckout = async (input) => {
      events.push("opening");
      entered();
      await gate;
      const result = await create(input);
      events.push("opened");
      return result;
    };
    const cancel = f.provider.cancelCustomerSubscriptions.bind(f.provider);
    f.provider.cancelCustomerSubscriptions = async (customerId) => {
      events.push("cancel");
      await cancel(customerId);
    };
    const opening = runAsTenant(f.actor, () => f.billing.checkout(f.actor));
    const result = opening.then(
      () => "handed-back",
      (error) => error.code,
    );
    await ready;
    await claimOrganizationForDeletion(db.prisma, { userId: f.userId, organizationId: f.org.id });
    const cancellation = f.billing.cancelOrganizationSubscriptions(f.org.id);
    release();
    expect(await result).toBe("CONFLICT");
    await cancellation;
    expect(events).toEqual(["opening", "opened", "cancel"]);
    expect(() => f.provider.completeCheckout(f.customerId)).toThrow(/checkout/);
  });
  it("refuses new checkout and portal for an organization already claimed for deletion", async () => {
    const f = await fixture();
    await claimOrganizationForDeletion(db.prisma, { userId: f.userId, organizationId: f.org.id });
    const create = vi.spyOn(f.provider, "createCheckout"),
      portal = vi.spyOn(f.provider, "createPortal");
    await expect(f.billing.checkout(f.actor)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.billing.portal(f.actor)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(create).not.toHaveBeenCalled();
    expect(portal).not.toHaveBeenCalled();
  });
  it("does not hand back work or clear a successor after losing its generation", async () => {
    const { org } = await fixture();
    let entered!: () => void, release!: () => void;
    const releaseGate = deferred();
    release = releaseGate.resolve;
    const enteredGate = deferred();
    entered = enteredGate.resolve;
    const ready = enteredGate.promise,
      gate = releaseGate.promise;
    const working = withCheckoutLease(db.prisma, org.id, async () => {
      entered();
      await gate;
      return { url: "https://billing.example.test/stale" };
    });
    const result = working.then(
      () => "handed-back",
      (error) => error.code,
    );
    await ready;
    await system.billingAccount.update({
      where: { organizationId: org.id },
      data: { checkoutLeaseExpiresAt: new Date(0) },
    });
    const next = await claimCheckoutLease(peer.prisma, org.id, 120_000);
    release();
    expect(await result).toBe("CONFLICT");
    expect(await checkoutLeaseHeld(peer.prisma, org.id, next!)).toBe(true);
  });
  it("releases a provider failure so the next checkout can proceed", async () => {
    const f = await fixture();
    const create = vi
      .spyOn(f.provider, "createCheckout")
      .mockRejectedValueOnce(new Error("Synthetic provider failure"));
    await expect(f.billing.checkout(f.actor)).rejects.toThrow("Synthetic provider failure");
    expect(
      await system.billingAccount.findUnique({ where: { organizationId: f.org.id } }),
    ).toMatchObject({ checkoutLeaseId: null, checkoutLeaseExpiresAt: null });
    await expect(f.billing.checkout(f.actor)).resolves.toHaveProperty("url");
    expect(create).toHaveBeenCalledTimes(2);
  });
});
