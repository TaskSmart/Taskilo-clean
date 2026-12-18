import { deadlineSignal } from "@rakazo/core";
import { z } from "zod";

const SANDBOX_ORIGIN = "https://api-m.sandbox.paypal.com";
export const paypalSandboxDetails = {
  providerName: "PayPal",
  setupUrl: "https://developer.paypal.com/dashboard/applications/sandbox",
};
const API_TIMEOUT_MS = 15_000;
const approvalOrigins = new Set(["https://www.sandbox.paypal.com", "https://sandbox.paypal.com"]);
const credentialsSchema = z.object({ access_token: z.string().min(1) });
const checkoutSchema = z.object({
  id: z.string().regex(/^[A-Z0-9-]+$/),
  links: z.array(z.object({ rel: z.string(), href: z.url() })),
});
const purchaseUnitSchema = z.object({
  reference_id: z.string(),
  amount: z.object({ currency_code: z.string(), value: z.string() }),
});
const orderSchema = z.object({
  id: z.string(),
  status: z.string(),
  purchase_units: z.array(purchaseUnitSchema).length(1),
});
const captureSchema = z.object({
  status: z.string(),
  purchase_units: z
    .array(
      z.object({
        payments: z.object({
          captures: z.array(
            z.object({
              status: z.string(),
              amount: purchaseUnitSchema.shape.amount,
            }),
          ),
        }),
      }),
    )
    .length(1),
});
const subscriptionSchema = z.object({
  plan_id: z.string(),
  custom_id: z.string(),
  status: z.string(),
});

export type PayPalSandboxCredentials = { clientId: string; clientSecret: string };

export class PayPalApiError extends Error {
  constructor(readonly status: number) {
    super(`PayPal sandbox API returned HTTP ${status}.`);
  }
}

export function paypalSandboxCredentials(env: NodeJS.ProcessEnv): PayPalSandboxCredentials | null {
  const clientId = env.PAYPAL_SANDBOX_CLIENT_ID?.trim();
  const clientSecret = env.PAYPAL_SANDBOX_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function paypalSandbox(credentials: PayPalSandboxCredentials, fetcher = fetch) {
  async function send(path: string, init: RequestInit, signal?: AbortSignal) {
    const response = await fetcher(`${SANDBOX_ORIGIN}${path}`, {
      ...init,
      redirect: "error",
      signal: deadlineSignal(API_TIMEOUT_MS, signal),
    });
    if (!response.ok) throw new PayPalApiError(response.status);
    return response;
  }

  async function authenticate(signal?: AbortSignal) {
    const authorization = Buffer.from(
      `${credentials.clientId}:${credentials.clientSecret}`,
    ).toString("base64");
    const response = await send(
      "/v1/oauth2/token",
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${authorization}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      },
      signal,
    );
    return credentialsSchema.parse(await response.json()).access_token;
  }

  async function approvalLink(
    path: string,
    input: { reference: string },
    body: unknown,
    signal?: AbortSignal,
  ) {
    const token = await authenticate(signal);
    const response = await send(
      path,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "PayPal-Request-Id": input.reference,
        },
        body: JSON.stringify(body),
      },
      signal,
    );
    const checkout = checkoutSchema.parse(await response.json());
    const approval = checkout.links.find(({ rel }) => rel === "payer-action" || rel === "approve");
    const approvalUrl = approval && new URL(approval.href);
    if (
      !approvalUrl ||
      !approvalOrigins.has(approvalUrl.origin) ||
      approvalUrl.username ||
      approvalUrl.password
    )
      throw new Error("PayPal did not return a sandbox approval URL.");
    return { id: checkout.id, url: approvalUrl.href };
  }

  return {
    async check(signal?: AbortSignal) {
      await authenticate(signal);
    },
    async createTestOrder(
      input: {
        amountCents: number;
        reference: string;
        returnUrl: string;
        cancelUrl: string;
        method?: "wallet" | "card";
      },
      signal?: AbortSignal,
    ) {
      if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0)
        throw new Error("The test order amount must be a positive number of cents.");
      const amount = {
        currency_code: "USD",
        value: (input.amountCents / 100).toFixed(2),
      };
      return approvalLink(
        "/v2/checkout/orders",
        input,
        {
          intent: "CAPTURE",
          purchase_units: [{ reference_id: input.reference, amount }],
          payment_source: {
            paypal: {
              experience_context: {
                landing_page: input.method === "card" ? "GUEST_CHECKOUT" : "LOGIN",
                shipping_preference: "NO_SHIPPING",
                user_action: "PAY_NOW",
                return_url: input.returnUrl,
                cancel_url: input.cancelUrl,
              },
            },
          },
        },
        signal,
      );
    },
    async captureTestOrder(
      input: { id: string; reference: string; amountCents: number },
      signal?: AbortSignal,
    ) {
      const token = await authenticate(signal);
      const path = `/v2/checkout/orders/${encodeURIComponent(input.id)}`;
      const headers = { Authorization: `Bearer ${token}` };
      const response = await send(path, { headers }, signal);
      const body: unknown = await response.json();
      const order = orderSchema.parse(body);
      const [unit] = order.purchase_units;
      const amount = (input.amountCents / 100).toFixed(2);
      if (
        order.id !== input.id ||
        unit?.reference_id !== input.reference ||
        unit.amount.currency_code !== "USD" ||
        unit.amount.value !== amount
      )
        return false;
      const completed = (body: unknown) => {
        const { status, purchase_units } = captureSchema.parse(body);
        return (
          status === "COMPLETED" &&
          purchase_units[0]?.payments.captures.some(
            (capture) =>
              capture.status === "COMPLETED" &&
              capture.amount.currency_code === "USD" &&
              capture.amount.value === amount,
          ) === true
        );
      };
      if (order.status === "COMPLETED") return completed(body);
      if (order.status !== "APPROVED") return false;

      const capture = await send(
        `${path}/capture`,
        {
          method: "POST",
          headers: {
            ...headers,
            "Content-Type": "application/json",
            "PayPal-Request-Id": `${input.reference}-c`,
            Prefer: "return=representation",
          },
          body: "{}",
        },
        signal,
      );
      return completed(await capture.json());
    },
    async createTestSubscription(
      input: { planId: string; reference: string; returnUrl: string; cancelUrl: string },
      signal?: AbortSignal,
    ) {
      return approvalLink(
        "/v1/billing/subscriptions",
        input,
        {
          plan_id: input.planId,
          custom_id: input.reference,
          application_context: {
            shipping_preference: "NO_SHIPPING",
            user_action: "SUBSCRIBE_NOW",
            return_url: input.returnUrl,
            cancel_url: input.cancelUrl,
          },
        },
        signal,
      );
    },
    async confirmTestSubscription(
      input: { id: string; reference: string; planId: string },
      signal?: AbortSignal,
    ) {
      const token = await authenticate(signal);
      const response = await send(
        `/v1/billing/subscriptions/${encodeURIComponent(input.id)}`,
        { headers: { Authorization: `Bearer ${token}` } },
        signal,
      );
      const subscription = subscriptionSchema.parse(await response.json());
      return (
        subscription.status === "ACTIVE" &&
        subscription.custom_id === input.reference &&
        subscription.plan_id === input.planId
      );
    },
  };
}
