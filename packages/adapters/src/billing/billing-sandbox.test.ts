import { MODEL_CREDIT_AMOUNTS } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { createBillingSandbox } from "./billing-sandbox.js";

const env = {
  apiHost: "127.0.0.1",
  webOrigin: "http://127.0.0.1:5173",
  nodeEnv: "development",
  authSecret: "test-secret",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("only captures the test order associated with the authenticated checkout request", async () => {
  vi.stubEnv("PAYPAL_SANDBOX_CLIENT_ID", "example-client");
  vi.stubEnv("PAYPAL_SANDBOX_CLIENT_SECRET", "example-secret");
  let reference: string | undefined;
  let callback: URL | undefined;
  const amount = { currency_code: "USD", value: (MODEL_CREDIT_AMOUNTS[0] / 100).toFixed(2) };
  const fetcher = vi.fn<typeof fetch>(async (request, init) => {
    const path = new URL(String(request)).pathname;
    if (path === "/v1/oauth2/token") return Response.json({ access_token: "example-token" });
    if (path === "/v2/checkout/orders") {
      const payload = JSON.parse(String(init?.body));
      reference = payload.purchase_units[0].reference_id;
      callback = new URL(payload.payment_source.paypal.experience_context.return_url);
      return Response.json({
        id: "TESTORDER",
        links: [
          { rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER" },
        ],
      });
    }
    if (path === "/v2/checkout/orders/OTHERORDER") {
      return Response.json({
        id: "OTHERORDER",
        status: "APPROVED",
        purchase_units: [{ reference_id: "another-order", amount }],
      });
    }
    if (path === "/v2/checkout/orders/TESTORDER") {
      return Response.json({
        id: "TESTORDER",
        status: "APPROVED",
        purchase_units: [{ reference_id: reference, amount }],
      });
    }
    if (path === "/v2/checkout/orders/TESTORDER/capture") {
      return Response.json({
        status: "COMPLETED",
        purchase_units: [{ payments: { captures: [{ status: "COMPLETED", amount }] } }],
      });
    }
    throw new Error(`Unexpected request to ${path}`);
  });
  vi.stubGlobal("fetch", fetcher);
  const sandbox = (await createBillingSandbox(env))!;
  await sandbox.checkout("card-top-up", "mobile");
  const returned = callback!.searchParams;
  returned.set("token", "OTHERORDER");
  await expect(sandbox.complete(returned)).resolves.toHaveProperty(
    "href",
    "taskilo://billing?sandboxCheckout=unverified",
  );
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/capture"))).toBe(false);
  returned.set("token", "TESTORDER");
  await expect(sandbox.complete(returned)).resolves.toHaveProperty(
    "href",
    "taskilo://billing?sandboxCheckout=paid",
  );
});

it("ignores a callback without signed checkout state", async () => {
  vi.stubEnv("PAYPAL_SANDBOX_CLIENT_ID", "example-client");
  vi.stubEnv("PAYPAL_SANDBOX_CLIENT_SECRET", "example-secret");
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const sandbox = (await createBillingSandbox(env))!;
  await expect(
    sandbox.complete(new URLSearchParams({ token: "TESTORDER" })),
  ).resolves.toHaveProperty("href", "http://127.0.0.1:5173/app?settings=billing");
  expect(fetcher).not.toHaveBeenCalled();
});
