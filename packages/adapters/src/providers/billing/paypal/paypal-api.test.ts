import { describe, expect, it, vi } from "vitest";
import { paypalSandbox } from "./paypal-api.js";

const credentials = { clientId: "example-client", clientSecret: "example-secret" };
const sandboxOrigin = "https://api-m.sandbox.paypal.com";
const approvalUrl = "https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER";
const order = {
  amountCents: 2000,
  reference: "test-order",
  returnUrl: "https://app.example.test/billing",
  cancelUrl: "https://app.example.test/billing",
};

describe("PayPal sandbox", () => {
  it("uses sandbox credentials to create an idempotent test order in USD", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "example-token" }))
      .mockResolvedValueOnce(
        Response.json({ id: "TESTORDER", links: [{ rel: "payer-action", href: approvalUrl }] }),
      );

    await expect(paypalSandbox(credentials, fetcher).createTestOrder(order)).resolves.toEqual({
      id: "TESTORDER",
      url: approvalUrl,
    });

    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      `${sandboxOrigin}/v1/oauth2/token`,
      expect.objectContaining({
        method: "POST",
        body: "grant_type=client_credentials",
        redirect: "error",
        headers: expect.objectContaining({
          Authorization: `Basic ${Buffer.from("example-client:example-secret").toString("base64")}`,
        }),
      }),
    );
    const [url, request] = fetcher.mock.calls[1] ?? [];
    expect(url).toBe(`${sandboxOrigin}/v2/checkout/orders`);
    expect(request).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer example-token", "PayPal-Request-Id": order.reference },
    });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      intent: "CAPTURE",
      purchase_units: [
        { reference_id: order.reference, amount: { currency_code: "USD", value: "20.00" } },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            return_url: order.returnUrl,
            cancel_url: order.cancelUrl,
            shipping_preference: "NO_SHIPPING",
          },
        },
      },
    });
  });

  it("stops before order creation when authentication fails", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("example error", { status: 401 }));
    await expect(paypalSandbox(credentials, fetcher).createTestOrder(order)).rejects.toThrow(
      "PayPal sandbox API returned HTTP 401.",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("creates a test subscription from the configured plan", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "example-token" }))
      .mockResolvedValueOnce(
        Response.json({ id: "I-TESTSUB", links: [{ rel: "approve", href: approvalUrl }] }),
      );
    const input = {
      planId: "P-TESTPLAN",
      reference: "test-subscription",
      returnUrl: order.returnUrl,
      cancelUrl: order.cancelUrl,
    };
    await expect(
      paypalSandbox(credentials, fetcher).createTestSubscription(input),
    ).resolves.toEqual({ id: "I-TESTSUB", url: approvalUrl });
    const [url, request] = fetcher.mock.calls[1] ?? [];
    expect(url).toBe(`${sandboxOrigin}/v1/billing/subscriptions`);
    expect(request?.headers).toMatchObject({ "PayPal-Request-Id": input.reference });
    expect(JSON.parse(String(request?.body))).toEqual({
      plan_id: input.planId,
      custom_id: input.reference,
      application_context: {
        return_url: input.returnUrl,
        cancel_url: input.cancelUrl,
        shipping_preference: "NO_SHIPPING",
        user_action: "SUBSCRIBE_NOW",
      },
    });
  });

  it("requests the hosted card page for a one-time card checkout", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "example-token" }))
      .mockResolvedValueOnce(
        Response.json({ id: "TESTORDER", links: [{ rel: "payer-action", href: approvalUrl }] }),
      );
    await paypalSandbox(credentials, fetcher).createTestOrder({ ...order, method: "card" });
    expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toMatchObject({
      payment_source: { paypal: { experience_context: { landing_page: "GUEST_CHECKOUT" } } },
    });
  });

  it("captures the approved test order with an idempotency key and checks the settled amount", async () => {
    const amount = { currency_code: "USD", value: "20.00" };
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "example-token" }))
      .mockResolvedValueOnce(
        Response.json({
          id: "TESTORDER",
          status: "APPROVED",
          purchase_units: [{ reference_id: order.reference, amount }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          status: "COMPLETED",
          purchase_units: [{ payments: { captures: [{ status: "COMPLETED", amount }] } }],
        }),
      );

    const params = { id: "TESTORDER", reference: order.reference, amountCents: 2000 };
    await expect(paypalSandbox(credentials, fetcher).captureTestOrder(params)).resolves.toBe(true);
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      `${sandboxOrigin}/v2/checkout/orders/TESTORDER/capture`,
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "PayPal-Request-Id": `${order.reference}-c` }),
      }),
    );
  });

  it("rejects a live checkout link returned by the sandbox", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "example-token" }))
      .mockResolvedValueOnce(
        Response.json({
          id: "TESTORDER",
          links: [
            { rel: "payer-action", href: "https://www.paypal.com/checkoutnow?token=TESTORDER" },
          ],
        }),
      );
    await expect(paypalSandbox(credentials, fetcher).createTestOrder(order)).rejects.toThrow(
      "PayPal did not return a sandbox approval URL.",
    );
  });
});
