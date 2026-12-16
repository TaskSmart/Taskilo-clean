import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { BillingSandboxCheckoutKind } from "@rakazo/contracts";
import {
  BILLING_SANDBOX_OUTCOME_QUERY,
  isLocalhostOrLoopbackIp,
  MOBILE_BILLING_CALLBACK_URL,
  MODEL_CREDIT_AMOUNTS,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";

export type BillingSandbox = NonNullable<Awaited<ReturnType<typeof createBillingSandbox>>>;
export const BILLING_SANDBOX_RETURN_PATH = "/api/v1/billing/sandbox/return";
const CHECKOUT_TTL_MS = 30 * 60 * 1000;
const stateSchema = z.tuple([
  z.uuid(),
  z.number().int(),
  z.enum(["order", "subscription"]),
  z.enum(["web", "mobile"]),
]);

export async function createBillingSandbox(env: {
  apiHost: string;
  authSecret: string;
  nodeEnv: string;
  webOrigin: string;
}) {
  const returnUrl = new URL("/app?settings=billing", env.webOrigin);
  if (
    env.nodeEnv === "production" ||
    !isLocalhostOrLoopbackIp(env.apiHost) ||
    !isLocalhostOrLoopbackIp(returnUrl.hostname)
  )
    return;

  const { PayPalApiError, paypalSandbox, paypalSandboxDetails, paypalSandboxCredentials } =
    await import("../providers/billing/paypal/paypal-api.js");
  const credentials = paypalSandboxCredentials(process.env);
  const client = credentials ? paypalSandbox(credentials) : null;
  const planId = process.env.PAYPAL_SANDBOX_PLAN_ID?.trim();
  const amountCents = MODEL_CREDIT_AMOUNTS[0];
  const status = {
    ...paypalSandboxDetails,
    checkoutAvailable: Boolean(client),
    subscriptionAvailable: Boolean(client && planId),
  };

  const sign = (state: string) =>
    createHmac("sha256", env.authSecret).update(`billing-sandbox:${state}`).digest("base64url");

  return {
    status,
    async checkout(
      kind: BillingSandboxCheckoutKind,
      surface: "mobile" | undefined,
      signal?: AbortSignal,
    ) {
      if (!client || (kind === "subscription" && !planId))
        throw new ClientError("NOT_FOUND", "This sandbox checkout is not configured.");
      const reference = randomUUID();
      const state = [
        reference,
        Date.now() + CHECKOUT_TTL_MS,
        kind === "subscription" ? "subscription" : "order",
        surface ?? "web",
      ].join(".");
      const callback = new URL(BILLING_SANDBOX_RETURN_PATH, returnUrl);
      callback.searchParams.set("state", `${state}.${sign(state)}`);
      // Both outcomes use the loopback HTTP callback so the hosted page can reach them.
      const cancelCallback = new URL(callback);
      cancelCallback.searchParams.set("cancel", "1");
      const input = {
        reference,
        returnUrl: callback.href,
        cancelUrl: cancelCallback.href,
      };
      try {
        const { url } =
          kind === "subscription" && planId
            ? await client.createTestSubscription({ ...input, planId }, signal)
            : await client.createTestOrder(
                { ...input, amountCents, method: kind === "card-top-up" ? "card" : "wallet" },
                signal,
              );
        return { url };
      } catch (error) {
        if (error instanceof PayPalApiError)
          throw new ClientError(
            "SERVICE_UNAVAILABLE",
            "The billing sandbox could not start checkout.",
          );
        throw error;
      }
    },
    async complete(search: URLSearchParams, signal?: AbortSignal) {
      const signedState = search.get("state");
      if (!client || !signedState || signedState.length > 200) return returnUrl;
      const parts = signedState.split(".");
      const signature = Buffer.from(parts.pop() ?? "");
      const expected = Buffer.from(sign(parts.join(".")));
      if (signature.length !== expected.length || !timingSafeEqual(signature, expected))
        return returnUrl;
      const state = stateSchema.safeParse([parts[0], Number(parts[1]), parts[2], parts[3]]);
      if (!state.success || parts.length !== 4 || state.data[1] < Date.now()) return returnUrl;
      const [reference, , kind, surface] = state.data;
      const destination = new URL(surface === "mobile" ? MOBILE_BILLING_CALLBACK_URL : returnUrl);
      if (search.has("cancel")) return destination;
      const id = search.get(kind === "order" ? "token" : "subscription_id");
      let completed: boolean | undefined;
      if (id && /^[A-Z0-9-]{1,64}$/.test(id)) {
        const verification =
          kind === "order"
            ? client.captureTestOrder({ id, reference, amountCents }, signal)
            : planId
              ? client.confirmTestSubscription({ id, reference, planId }, signal)
              : undefined;
        completed = await bestEffort("verify sandbox checkout", verification);
      }
      destination.searchParams.set(
        BILLING_SANDBOX_OUTCOME_QUERY,
        completed ? (kind === "order" ? "paid" : "active") : "unverified",
      );
      return destination;
    },
  };
}
