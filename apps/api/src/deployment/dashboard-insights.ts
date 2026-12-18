import { availableParallelism, freemem, loadavg, totalmem } from "node:os";
import type { BillingPlanPayment } from "@rakazo/adapter-kit";
import { BOT_TEMPLATE_IMPORT_KEY_PREFIX, COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { BOT_TEMPLATES, MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { dashboardActivityWindow } from "./activity.js";

export function hostStats() {
  return {
    cpus: availableParallelism(),
    load: process.platform === "win32" ? null : (loadavg()[0] ?? null),
    freeBytes: freemem(),
    totalBytes: totalmem(),
  };
}
export async function adoption(db: PrismaClient, now = new Date()) {
  const { from, through } = dashboardActivityWindow(now);
  const [imports, activeRoutines, failedRoutines, toolFailures, coach, days] = await Promise.all([
    db.agentImport.groupBy({
      by: ["importKey"],
      where: {
        source: "template",
        bot: { archivedAt: null },
        importKey: { in: BOT_TEMPLATES.map((t) => BOT_TEMPLATE_IMPORT_KEY_PREFIX + t.id) },
      },
      _count: true,
    }),
    db.routine.count({ where: { active: true, bot: { archivedAt: null } } }),
    db.run.count({
      where: {
        routineId: { not: null },
        status: "failed",
        completedAt: { gte: from, lte: through },
      },
    }),
    db.$queryRaw<
      { total: number }[]
    >`SELECT count(*)::int AS total FROM audit_events WHERE action='tool.call' AND outcome='failure' AND "createdAt" BETWEEN ${from} AND ${through}`,
    db.$queryRaw<
      { users: number; active: number }[]
    >`SELECT count(DISTINCT "userId")::int AS users,count(DISTINCT "userId") FILTER(WHERE "updatedAt" BETWEEN ${from} AND ${through})::int AS active FROM coach_records`,
    db.$queryRaw<{ date: string; active: number; bots: number; routines: number; coach: number }[]>`
 WITH runs_by_day AS (
 SELECT r."createdAt"::date AS d,count(DISTINCT r."userId") FILTER(WHERE r.trigger='user')::int AS active,
 count(DISTINCT r."botId")::int AS bots,count(*) FILTER(WHERE r."routineId" IS NOT NULL)::int AS routines
 FROM runs r JOIN "user" u ON u.id=r."userId" WHERE r."createdAt" BETWEEN ${from} AND ${through}
 AND right(lower(u.email),length(${MESSAGING_EMAIL_SUFFIX}))<>${MESSAGING_EMAIL_SUFFIX} GROUP BY 1
 ), coach_by_day AS (
 SELECT "createdAt"::date AS d,count(DISTINCT "userId")::int AS coach FROM coach_records WHERE "createdAt" BETWEEN ${from} AND ${through} GROUP BY 1
 )
 SELECT to_char(day,'YYYY-MM-DD') AS date,coalesce(active,0) AS active,coalesce(bots,0) AS bots,coalesce(routines,0) AS routines,coalesce(coach,0) AS coach
 FROM generate_series(${from}::timestamp,${through}::timestamp,interval '1 day') day
 LEFT JOIN runs_by_day r ON r.d=day LEFT JOIN coach_by_day c ON c.d=day ORDER BY day DESC`,
  ]);
  const count = (key: string) =>
    imports.find((row) => row.importKey === BOT_TEMPLATE_IMPORT_KEY_PREFIX + key)?._count ?? 0;
  return {
    activeRoutines,
    failedRoutines,
    toolFailures: toolFailures[0]!.total,
    coachUsers: coach[0]!.users,
    coachActive: coach[0]!.active,
    coachBots: count(COACH_TEMPLATE_ID),
    templates: BOT_TEMPLATES.map((t) => ({ name: t.name, total: count(t.id) }))
      .filter((t) => t.total)
      .sort((a, b) => b.total - a.total),
    days,
  };
}
function startOfMonth(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
export async function dashboardSpend(db: PrismaClient, now = new Date()) {
  const start = startOfMonth(now);
  const dates = { gte: start, lte: now };
  const [paying, started, ended, costs, bots, accounts] = await Promise.all([
    db.billingAccount.count({ where: { status: "active", paidAt: { not: null } } }),
    db.billingAccount.count({ where: { subscribedAt: dates } }),
    db.billingAccount.count({ where: { endedAt: dates } }),
    db.$queryRaw<{ totalUsd: number; hostedUsd: number; unpriced: number }[]>`
 SELECT coalesce(sum("costUsd"),0) AS "totalUsd",coalesce(sum("costUsd") FILTER(WHERE billing IN ('deployment','credits') OR "fundingSource"='operator'),0) AS "hostedUsd", count(*) FILTER(WHERE "costUsd" IS NULL)::int AS unpriced FROM usage_records WHERE "createdAt" BETWEEN ${start} AND ${now}`,
    db.$queryRaw<{ name: string; cost: number }[]>`
 SELECT b.name,sum(r."costUsd") AS cost FROM usage_records r JOIN bots b ON b.id=r."botId" WHERE r."createdAt" BETWEEN ${start} AND ${now} AND r."costUsd" IS NOT NULL GROUP BY b.id,b.name ORDER BY cost DESC,b.id LIMIT 10`,
    db.$queryRaw<{ name: string; cost: number }[]>`
 SELECT left(u.email,1)||'•••@'||split_part(u.email,'@',2) AS name,sum(r."costUsd") AS cost FROM usage_records r JOIN "user" u ON u.id=r."userId" WHERE r."createdAt" BETWEEN ${start} AND ${now} AND r."costUsd" IS NOT NULL AND right(lower(u.email),length(${MESSAGING_EMAIL_SUFFIX}))<>${MESSAGING_EMAIL_SUFFIX} GROUP BY u.id,u.email ORDER BY cost DESC,u.id LIMIT 10`,
  ]);
  return { paying, started, ended, ...costs[0]!, bots, accounts };
}
export async function dashboardRevenue(
  deps: Pick<RouterDeps, "prisma" | "dashboardPayments">,
  now = new Date(),
) {
  const report = {
    asOf: now.toISOString(),
    payers: 0,
    paidCents: 0,
    reversedCents: 0,
    failed: 0,
    excluded: 0,
    unavailable: !deps.dashboardPayments,
  };
  if (!deps.dashboardPayments) return report;
  const since = startOfMonth(now);
  const accounts = await deps.prisma.billingAccount.findMany({ select: { customerId: true } });
  const invoices = new Map<string, { customerId: string; payment: BillingPlanPayment } | null>();
  for (const account of accounts) {
    let entries: BillingPlanPayment[];
    try {
      entries = await deps.dashboardPayments(account.customerId, since);
    } catch {
      report.failed++;
      continue;
    }
    for (const payment of entries) {
      const { invoiceId, createdAt, amountCents, currency } = payment;
      if (createdAt < since || createdAt > now) continue;
      const prior = invoices.get(invoiceId);
      if (prior === null) continue;
      if (
        !invoiceId.trim() ||
        !Number.isFinite(createdAt.getTime()) ||
        payment.reconciliationRequired ||
        currency.toLowerCase() !== "usd" ||
        !Number.isSafeInteger(amountCents) ||
        amountCents < 0 ||
        (prior &&
          (prior.customerId !== account.customerId ||
            prior.payment.createdAt.getTime() !== createdAt.getTime() ||
            prior.payment.amountCents !== amountCents ||
            prior.payment.reversed !== payment.reversed))
      ) {
        // A later duplicate cannot restore an invoice with conflicting evidence.
        invoices.set(invoiceId, null);
        report.excluded++;
        continue;
      }
      invoices.set(invoiceId, { customerId: account.customerId, payment });
    }
  }
  const payers = new Set<string>();
  for (const invoice of invoices.values()) {
    if (!invoice) continue;
    const { payment, customerId } = invoice;
    if (!Number.isSafeInteger(report.paidCents + payment.amountCents)) {
      report.excluded++;
      continue;
    }
    report.paidCents += payment.amountCents;
    if (payment.reversed) report.reversedCents += payment.amountCents;
    else if (payment.amountCents > 0) payers.add(customerId);
  }
  report.payers = payers.size;
  return report;
}
