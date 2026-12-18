import { isIP } from "node:net";
import type { HistoryEntry, HistoryFilter } from "@rakazo/contracts";
import { SecurityEventTypeSchema } from "@rakazo/contracts";
import { MESSAGING_EMAIL_SUFFIX } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { Prisma } from "@rakazo/db";

export const pageSize = 25;
function pageWindow(cursor: HistoryFilter["cursor"], key: Prisma.Sql) {
  return cursor
    ? Prisma.sql`AND (r."createdAt", ${key}) < (${new Date(cursor.createdAt)},${cursor.id})`
    : Prisma.empty;
}

export async function dashboardPresence(db: PrismaClient, now = new Date()) {
  const foreground = await db.$queryRaw<{ until: Date; accounts: number }[]>`
 WITH live AS (
 SELECT max(s."foregroundAt")+interval '75 seconds' AS until
 FROM "session" s JOIN "user" u ON s."userId"=u.id
 WHERE s."expiresAt">${now} AND u."deactivatedAt" IS NULL
 AND s."foregroundAt" BETWEEN ${now}::timestamp-interval '75 seconds' AND ${now}
 AND right(lower(u.email),length(${MESSAGING_EMAIL_SUFFIX}))<>${MESSAGING_EMAIL_SUFFIX}
 GROUP BY s."userId")
 SELECT date_trunc('second',until) AS until,count(*)::int AS accounts FROM live GROUP BY 1 ORDER BY 1`;
  return foreground.map((r) => ({ ...r, until: r.until.toISOString() }));
}

export async function accessSummary(db: PrismaClient, now = new Date()) {
  const day = new Date(now.getTime() - 86400000);
  const recent = new Date(now.getTime() - 300000);
  const since = new Date(now.getTime() - 900000);
  const [risks, events, sessions] = await Promise.all([
    db.$queryRaw<
      {
        failedSources: number;
        unusual: number;
        newClients: number;
        latestLogin: Date | null;
        latestFailure: Date | null;
      }[]
    >`
 WITH failures AS (
 SELECT ip, (array_agg("createdAt" ORDER BY "createdAt"))[5] AS fifth
 FROM security_events WHERE type='auth.sign_in.failed' AND "createdAt" BETWEEN ${since} AND ${now} AND nullif(ip,'') IS NOT NULL GROUP BY ip HAVING count(*)>=5
 ), logins AS (
 SELECT ip,"userId","userAgent","createdAt" FROM security_events WHERE type='auth.sign_in' AND "createdAt" BETWEEN ${day} AND ${now}
 )
 SELECT (SELECT count(*)::int FROM failures) AS "failedSources",
 (SELECT count(*)::int FROM logins l JOIN failures f ON f.ip=l.ip AND f.fifth<=l."createdAt") AS unusual,
 (SELECT count(*)::int FROM logins l WHERE nullif(l."userAgent",'') IS NOT NULL AND EXISTS(SELECT 1 FROM security_events p WHERE p.type='auth.sign_in' AND p."userId"=l."userId" AND p."createdAt"<l."createdAt" AND p."userAgent" IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM security_events p WHERE p.type='auth.sign_in' AND p."userId"=l."userId" AND p."createdAt"<l."createdAt" AND p."userAgent"=l."userAgent")) AS "newClients",
 (SELECT max("createdAt") FROM logins) AS "latestLogin",
 (SELECT max("createdAt") FROM security_events WHERE type='auth.sign_in.failed' AND "createdAt" BETWEEN ${day} AND ${now}) AS "latestFailure"`,
    db.$queryRaw<{ signIns: number; failures: number; signedInAccounts: number }[]>`
    SELECT count(*) FILTER (WHERE type='auth.sign_in')::int AS "signIns",
      count(*) FILTER (WHERE type='auth.sign_in.failed')::int AS failures,
      count(DISTINCT "userId") FILTER (WHERE type='auth.sign_in')::int AS "signedInAccounts"
    FROM security_events WHERE type IN ('auth.sign_in','auth.sign_in.failed') AND "createdAt" BETWEEN ${day} AND ${now}`,
    db.$queryRaw<{ sessions: number; recentAccounts: number }[]>`
    SELECT count(*)::int AS sessions,count(DISTINCT s."userId") FILTER (WHERE s."lastRequestAt" BETWEEN ${recent} AND ${now})::int AS "recentAccounts"
    FROM "session" s JOIN "user" u ON u.id=s."userId" WHERE s."expiresAt">${now} AND u."deactivatedAt" IS NULL
    AND right(lower(u.email),length(${MESSAGING_EMAIL_SUFFIX}))<>${MESSAGING_EMAIL_SUFFIX}`,
  ]);
  const risk = risks[0]!;
  return {
    ...events[0]!,
    ...sessions[0]!,
    ...risk,
    latestLogin: risk.latestLogin?.toISOString() ?? null,
    latestFailure: risk.latestFailure?.toISOString() ?? null,
  };
}

function network(ip: string | null) {
  if (!ip || ip.includes("%")) return null;
  if (isIP(ip) === 4) return `${ip.split(".").slice(0, 3).join(".")}.0/24`;
  if (isIP(ip) === 6) {
    const [left, right] = ip.split("::");
    const start = left ? left.split(":") : [];
    const end = right ? right.split(":") : [];
    const parts = [...start, ...Array(8 - start.length - end.length).fill("0"), ...end];
    return `${parts.slice(0, 3).join(":")}::/48`;
  }
  return null;
}
// Classify before pagination. A mobile browser can match more than one pattern.
const deviceClass = Prisma.sql`CASE
  WHEN r."userAgent" ~* 'android' THEN 'android'
  WHEN r."userAgent" ~* 'iphone|ipad|ipod' THEN 'ios'
  WHEN r."userAgent" ~* 'electron/' THEN 'desktop'
  WHEN r."userAgent" ~* 'mozilla/' THEN 'web'
  ELSE NULL END`;
function method(path: string | null): HistoryEntry["method"] {
  switch (path) {
    case "/sign-in/email":
      return "password";
    case "/sign-in/email-otp":
      return "code";
    case "/mobile-passkey/exchange":
    case "/passkey/verify-authentication":
      return "passkey";
    case "/callback/:id":
      return "federated";
    default:
      return null;
  }
}
const knownActions = new Set([
  "audit_log.exported",
  "billing.invoice.refund_requested",
  "billing.invoice.refund_result",
  "billing.subscriptions.cancel_requested",
  "billing.subscriptions.canceled",
  "organization.created",
  "organization.deleted",
  "organization.invitation.cancelled",
  "organization.invitation.created",
  "organization.member.joined",
  "organization.member.removed",
  "organization.member.role_changed",
  "organization.renamed",
  "space.created",
  "space.deleted",
  "space.member.added",
  "space.renamed",
  "tool.call",
  "adminDashboard.accountAction",
  "adminDashboard.accountAction.suspend",
  "adminDashboard.accountAction.reactivate",
  "adminDashboard.accountAction.revoke",
  "adminDashboard.accountAction.revokeAll",
  "adminDashboard.accountAction.resetPassword",
  "adminDashboard.addAdministrator",
  "adminDashboard.removeAdministrator",
  "adminDashboard.updateModelSettings",
  "adminDashboard.updateSignupPolicy",
  "adminDashboard.saveConnector",
]);
type Row = {
  id: string;
  createdAt: Date;
  email: string | null;
  event: string;
  ip: string | null;
  device: HistoryEntry["device"];
  via: string | null;
  provider: string | null;
  expiresAt: Date | null;
  lastRequestAt: Date | null;
  outcome: string | null;
};
export async function dashboardHistory(
  db: PrismaClient,
  { view, cursor, query, userId, platform, days = 30 }: HistoryFilter,
  now = new Date(),
) {
  const sessions = view === "sessions";
  const audit = view === "audit";
  // Never select a session token, expose a session ID, or return unfiltered event metadata.
  const key = sessions
    ? Prisma.sql`encode(sha256(convert_to(r.id,'UTF8')),'hex')`
    : Prisma.sql`r.id`;
  const source = sessions
    ? Prisma.sql`"session"`
    : audit
      ? Prisma.sql`audit_events`
      : Prisma.sql`security_events`;
  const fields = sessions
    ? Prisma.sql`'session' AS event,r."ipAddress" AS ip,r."expiresAt",r."lastRequestAt",NULL AS via,NULL AS outcome`
    : audit
      ? Prisma.sql`r.action AS event,r.ip,NULL AS "expiresAt",NULL AS "lastRequestAt",NULL AS via,r.outcome`
      : Prisma.sql`CASE WHEN r.metadata->>'procedure' = 'adminDashboard.accountAction' AND r.metadata->>'action' IN ('suspend','reactivate','revoke','revokeAll','resetPassword') THEN 'adminDashboard.accountAction.' || (r.metadata->>'action') WHEN r.metadata->>'procedure' IN ('adminDashboard.accountAction','adminDashboard.addAdministrator','adminDashboard.removeAdministrator','adminDashboard.updateModelSettings','adminDashboard.updateSignupPolicy','adminDashboard.saveConnector') THEN r.metadata->>'procedure' ELSE r.type END AS event,r.ip,NULL AS "expiresAt",NULL AS "lastRequestAt",coalesce(r.metadata->>'via',r.metadata->>'path') AS via,NULL AS outcome`;
  const filter =
    view === "logins"
      ? Prisma.sql`AND r.type IN ('auth.sign_in','auth.sign_in.failed','auth.sign_out','auth.session.revoked')`
      : view === "failed"
        ? Prisma.sql`AND r.type='auth.sign_in.failed'`
        : Prisma.empty;
  const term = query?.toLowerCase();
  const rows = await db.$queryRaw<Row[]>`
    SELECT ${key} AS id,r."createdAt",u.email,${deviceClass} AS device,${fields},${sessions || audit ? Prisma.sql`NULL` : Prisma.sql`r.metadata->>'provider'`} AS provider
    FROM ${source} r LEFT JOIN "user" u ON ${audit ? Prisma.sql`r."actorType"='user' AND u.id=r."actorId"` : Prisma.sql`u.id=r."userId"`}
    WHERE ${
      sessions
        ? Prisma.sql`r."expiresAt">${now} AND u.id IS NOT NULL AND u."deactivatedAt" IS NULL AND right(lower(u.email),length(${MESSAGING_EMAIL_SUFFIX}))<>${MESSAGING_EMAIL_SUFFIX}`
        : Prisma.sql`r."createdAt" BETWEEN ${new Date(now.getTime() - days * 86400000)} AND ${now}`
    }
    ${filter} ${userId ? Prisma.sql`AND u.id=${userId}` : Prisma.empty} ${term ? Prisma.sql`AND (strpos(lower(u.email),${term})>0 OR strpos(lower(u.name),${term})>0)` : Prisma.empty}
    ${platform ? Prisma.sql`AND ${deviceClass} IS NOT DISTINCT FROM ${platform === "unknown" ? null : platform}` : Prisma.empty}
    ${pageWindow(cursor, key)}
    ORDER BY r."createdAt" DESC,${key} DESC LIMIT ${pageSize + 1}`;
  const last = rows[pageSize - 1];
  return {
    rows: rows.slice(0, pageSize).map(
      (row): HistoryEntry => ({
        at: row.createdAt.toISOString(),
        account:
          row.email && !row.email.endsWith(MESSAGING_EMAIL_SUFFIX) && row.email.includes("@")
            ? `${row.email.slice(0, 1)}•••${row.email.slice(row.email.lastIndexOf("@"))}`
            : null,
        event: sessions
          ? "session"
          : knownActions.has(row.event)
            ? row.event
            : (SecurityEventTypeSchema.safeParse(row.event).data ?? (audit ? "audit" : "other")),
        method: method(row.via),
        provider:
          row.via === "/callback/:id" && row.provider && /^[a-zA-Z0-9_-]{1,40}$/.test(row.provider)
            ? row.provider
            : null,
        sessionRef: sessions && userId ? row.id : null,
        device: row.device,
        network: network(row.ip),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        lastRequestAt: row.lastRequestAt?.toISOString() ?? null,
        outcome:
          row.outcome === "success" || row.outcome === "failure" || row.outcome === "denied"
            ? row.outcome
            : null,
      }),
    ),
    nextCursor:
      rows.length > pageSize && last
        ? { createdAt: last.createdAt.toISOString(), id: last.id }
        : null,
  };
}
