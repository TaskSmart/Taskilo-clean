import type { InventoryFilter } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { dashboardActivityWindow } from "./activity.js";
import { pageSize } from "./dashboard-history.js";
import { hostStats } from "./dashboard-insights.js";

export async function inventory(db: PrismaClient, { query, cursor, view }: InventoryFilter) {
  const date = cursor && new Date(cursor.createdAt);
  const where = {
    ...(query ? { name: { contains: query, mode: "insensitive" as const } } : {}),
    ...(date && cursor
      ? { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: cursor.id } }] }
      : {}),
  };
  const options = {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: pageSize + 1,
  };
  const select = { id: true, name: true, createdAt: true };
  const items =
    view === "organizations"
      ? (
          await db.organization.findMany({
            ...options,
            where,
            select: {
              ...select,
              _count: { select: { members: true, spaces: { where: { deletingAt: null } } } },
            },
          })
        ).map((r) => ({ ...r, parent: null, members: r._count.members, children: r._count.spaces }))
      : view === "spaces"
        ? (
            await db.space.findMany({
              ...options,
              where: { ...where, deletingAt: null },
              select: {
                ...select,
                organization: { select: { name: true } },
                _count: { select: { memberships: true, bots: { where: { archivedAt: null } } } },
              },
            })
          ).map((r) => ({
            ...r,
            parent: r.organization.name,
            members: r._count.memberships,
            children: r._count.bots,
          }))
        : (
            await db.bot.findMany({
              ...options,
              where: { ...where, archivedAt: null, space: { deletingAt: null } },
              select: {
                ...select,
                space: { select: { name: true } },
                _count: { select: { runs: true } },
              },
            })
          ).map((r) => ({ ...r, parent: r.space.name, members: null, children: r._count.runs }));
  const last = items[pageSize - 1];
  return {
    rows: items.slice(0, pageSize).map(({ name, parent, createdAt, members, children }) => ({
      name,
      parent,
      createdAt: createdAt.toISOString(),
      members,
      children,
    })),
    nextCursor:
      items.length > pageSize && last
        ? { id: last.id, createdAt: last.createdAt.toISOString() }
        : null,
  };
}

async function queueCounts(db: PrismaClient) {
  const [permission] = await db.$queryRaw<{ allowed: boolean }[]>`
 SELECT has_schema_privilege(n.oid,'USAGE') AND has_table_privilege(c.oid,'SELECT') AS allowed
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='graphile_worker' AND c.relname='jobs'`;
  if (!permission?.allowed) return null;
  const [counts] = await db.$queryRaw<
    { ready: number; scheduled: number; locked: number; exhausted: number }[]
  >`
 SELECT count(*) FILTER (WHERE locked_at IS NULL AND attempts<max_attempts AND run_at<=now())::int AS ready,
 count(*) FILTER (WHERE locked_at IS NULL AND attempts<max_attempts AND run_at>now())::int AS scheduled,
 count(*) FILTER (WHERE locked_at IS NOT NULL)::int AS locked,
 count(*) FILTER (WHERE locked_at IS NULL AND attempts>=max_attempts)::int AS exhausted FROM graphile_worker.jobs`;
  return counts ?? null;
}

export async function operationsSnapshot(db: PrismaClient, now = new Date()) {
  const completedAt = { gte: new Date(now.getTime() - 86400000), lte: now };
  const [stats, jobs, running, queued, failed, completed] = await Promise.all([
    db.$queryRaw<{ bytes: bigint; connections: number; active: number; deadlocks: bigint }[]>`
 SELECT pg_database_size(current_database()) AS bytes,numbackends AS connections,deadlocks,
 (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database() AND state='active' AND pid<>pg_backend_pid()) AS active
 FROM pg_stat_database WHERE datname=current_database()`,
    queueCounts(db),
    db.run.count({ where: { status: "running" } }),
    db.run.count({ where: { status: "queued" } }),
    db.run.count({ where: { status: "failed", completedAt } }),
    db.run.count({ where: { status: "completed", completedAt } }),
  ]);
  const row = stats[0]!;
  return {
    at: now.toISOString(),
    host: hostStats(),
    databaseBytes: Number(row.bytes),
    connections: row.connections,
    activeQueries: row.active,
    deadlocks: Number(row.deadlocks),
    uptimeSeconds: Math.floor(process.uptime()),
    jobs,
    running,
    queued,
    failed,
    completed,
  };
}

export async function financeSnapshot(db: PrismaClient, now = new Date()) {
  const { from, through } = dashboardActivityWindow(now);
  const [active, trial, overdue, cancelling, purchases, pending] = await Promise.all([
    db.billingAccount.count({ where: { status: "active" } }),
    db.billingAccount.count({ where: { status: "trialing" } }),
    db.billingAccount.count({ where: { status: { in: ["past_due", "unpaid"] } } }),
    db.billingAccount.count({
      where: { cancelAtPeriodEnd: true, status: { in: ["active", "trialing"] } },
    }),
    db.modelCreditEntry.aggregate({
      where: {
        createdAt: { gte: from, lte: through },
        source: { startsWith: "purchase:" },
        pending: false,
        amountMicros: { gt: 0 },
      },
      _sum: { amountMicros: true },
      _count: true,
    }),
    db.modelCreditEntry.count({ where: { pending: true } }),
  ]);
  return {
    active,
    trial,
    overdue,
    cancelling,
    purchases: purchases._count,
    purchasedMicros: String(purchases._sum.amountMicros ?? 0),
    pending,
  };
}
