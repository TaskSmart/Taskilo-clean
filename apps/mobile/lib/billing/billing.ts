import type { BillingStatus } from "@rakazo/contracts";
import { MOBILE_BILLING_CALLBACK_URL } from "@rakazo/contracts";
import { subscriptionLive } from "@rakazo/core";
import { Linking } from "react-native";
import type { SaveSend } from "../query/query";

export type Plan = "byok" | "credits";

/** What the own-key plan's button does: a first trial, a paid checkout, or no payment at all. */
export function ownKeyOffer(status: BillingStatus): "trial" | "subscribe" | "free" {
  if (!status.byokPriceCents) return "free";
  return status.trialAvailable && !status.byokFreeUntil ? "trial" : "subscribe";
}

/** A plan that runs out on its own: a trial, a free period, or a canceled renewal. */
export function planEndsAt(status: BillingStatus): string | null {
  if (status.byokFreeUntil) return status.byokFreeUntil;
  if (status.state === "trialing") return status.trialEndsAt ?? null;
  return status.cancelAtPeriodEnd ? (status.currentPeriodEndsAt ?? null) : null;
}

/** The plan the organization pays with, once it has access. */
export function currentPlan(status: BillingStatus): Plan | null {
  if (!status.access) return null;
  return status.funding === "byok" ? "byok" : status.funding === "credits" ? "credits" : null;
}

/** The plan the organization is on, as shown when changing plans; a free period is no plan yet. */
export function subscribedPlan(status: BillingStatus): Plan | null {
  if (status.byokFreeUntil) return null;
  const plan = currentPlan(status);
  // Credits bought once, or left from a lapsed monthly plan, are a balance, not a plan to keep.
  if (plan === "credits")
    return status.monthlyAmountCents && subscriptionLive(status.state) ? plan : null;
  return plan;
}

/**
 * Whether a checkout changed the plan. A canceled checkout returns to the same status, and
 * an organization that already had access (a free period, or changing plans) still has it.
 */
export function purchaseCompleted(before: BillingStatus, after: BillingStatus): boolean {
  if (!after.access) return false;
  return (
    !before.access ||
    after.state !== before.state ||
    after.funding !== before.funding ||
    after.monthlyAmountCents !== before.monthlyAmountCents ||
    after.byokFreeUntil !== before.byokFreeUntil
  );
}

let paywallShown = false;

/** The paywall holds the app until a plan is chosen; the inbox must not stack a second one. */
export function setPaywallShown(shown: boolean) {
  paywallShown = shown;
}

export function isPaywallShown() {
  return paywallShown;
}

export async function openHostedBillingSession(url: string): Promise<string | undefined> {
  // Defer the native module so billing still opens (in Safari) on older binaries.
  const browser = await import("expo-web-browser").catch(() => null);
  if (!browser) {
    await Linking.openURL(url);
    return;
  }
  const result = await browser.openAuthSessionAsync(url, MOBILE_BILLING_CALLBACK_URL, {
    preferEphemeralSession: true,
  });
  return result.type === "success" ? result.url : undefined;
}

/** Read the result directly after hosted checkout so the app does not wait on the webhook. */
export async function openBillingPage(url: string, send: SaveSend): Promise<BillingStatus> {
  await openHostedBillingSession(url);
  return send("billing/refresh", undefined);
}
