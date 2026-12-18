import type { BillingPlanPayment } from "@rakazo/adapter-kit";
import { expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { dashboardRevenue } from "./dashboard-insights.js";

const prisma = {
  billingAccount: { findMany: async () => [{ customerId: "first" }, { customerId: "second" }] },
} as unknown as RouterDeps["prisma"];
const now = new Date("2026-02-18T00:00:00Z");
const payment: BillingPlanPayment = {
  invoiceId: "example",
  amountCents: 1200,
  createdAt: new Date("2026-02-01T00:00:00Z"),
  currency: "usd",
  reversed: false,
};
it("counts a monthly invoice once and excludes fully reversed customers from payers", async () => {
  const report = await dashboardRevenue(
    {
      prisma,
      dashboardPayments: async (id) =>
        id === "first"
          ? [
              payment,
              payment,
              { ...payment, invoiceId: "old", createdAt: new Date("2026-01-31T23:59:59Z") },
            ]
          : [{ ...payment, invoiceId: "other", reversed: true }],
    },
    now,
  );
  expect(report).toMatchObject({
    payers: 1,
    paidCents: 2400,
    reversedCents: 1200,
    excluded: 0,
    failed: 0,
    unavailable: false,
  });
});
it("marks missing provider results and incompatible currencies as incomplete", async () => {
  const report = await dashboardRevenue(
    {
      prisma,
      dashboardPayments: async (id) => {
        if (id === "first") throw new Error("Offline");
        return [{ ...payment, currency: "eur" }];
      },
    },
    now,
  );
  expect(report).toMatchObject({ failed: 1, excluded: 1, paidCents: 0 });
});

it("withholds an invoice with an unresolved adjustment even when marked reversed", async () => {
  const report = await dashboardRevenue(
    {
      prisma,
      dashboardPayments: async () => [{ ...payment, reversed: true, reconciliationRequired: true }],
    },
    now,
  );
  expect(report).toMatchObject({ excluded: 1, payers: 0, paidCents: 0, reversedCents: 0 });
});

it("withholds conflicting invoice snapshots regardless of their order", async () => {
  const report = await dashboardRevenue(
    {
      prisma,
      dashboardPayments: async (id) =>
        id === "first" ? [payment, { ...payment, reversed: true }, payment] : [],
    },
    now,
  );
  expect(report).toMatchObject({ excluded: 1, payers: 0, paidCents: 0, reversedCents: 0 });
});

it("does not attribute one invoice to two accounts", async () => {
  const report = await dashboardRevenue({ prisma, dashboardPayments: async () => [payment] }, now);
  expect(report).toMatchObject({ excluded: 1, payers: 0, paidCents: 0 });
});

it("rejects invalid payment dates and totals outside exact cent precision", async () => {
  const report = await dashboardRevenue(
    {
      prisma,
      dashboardPayments: async (id) =>
        id === "second"
          ? []
          : [
              payment,
              { ...payment, invoiceId: "missing-date", createdAt: new Date(NaN) },
              { ...payment, invoiceId: "overflow", amountCents: Number.MAX_SAFE_INTEGER },
            ],
    },
    now,
  );
  expect(report).toMatchObject({ excluded: 2, paidCents: 1200 });
});
