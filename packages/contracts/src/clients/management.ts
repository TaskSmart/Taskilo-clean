import * as z from "zod";
import { Id } from "../ids.js";

export const DashboardReaderSchema = z.enum(["support", "finance", "operations"]);
export const DashboardGrantSchema = z.enum(["admin", ...DashboardReaderSchema.options]);
export type DashboardGrant = z.infer<typeof DashboardGrantSchema>;
export const DashboardRoleSchema = z.enum(["owner", ...DashboardGrantSchema.options]);
export type DashboardRole = z.infer<typeof DashboardRoleSchema>;

const count = z.int().nonnegative();
const timestamp = z.iso.datetime();
const cursor = z.object({ id: Id.max(256), createdAt: timestamp });
const page = z.object({ query: z.string().trim().max(160).optional(), cursor: cursor.optional() });
const platform = z.enum(["ios", "android", "desktop", "web"]);
export const HistoryInput = page.extend({
  platform: platform.or(z.literal("unknown")).optional(),
  userId: Id.max(256).optional(),
  view: z.enum(["logins", "failed", "sessions", "security", "audit"]),
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).optional(),
});
export type HistoryFilter = z.infer<typeof HistoryInput>;
export const HistoryPage = z.object({
  rows: z.array(
    z.object({
      at: timestamp,
      account: z.string().nullable(),
      event: z.string(),
      network: z.string().nullable(),
      provider: z.string().nullable(),
      sessionRef: z.string().nullable(),
      method: z.enum(["password", "code", "passkey", "federated"]).nullable(),
      device: platform.nullable(),
      expiresAt: timestamp.nullable(),
      lastRequestAt: timestamp.nullable(),
      outcome: z.enum(["success", "failure", "denied"]).nullable(),
    }),
  ),
  nextCursor: cursor.nullable(),
});
export type HistoryEntry = z.infer<typeof HistoryPage>["rows"][number];
export const DashboardPresence = z.array(z.object({ until: timestamp, accounts: count }));
export const AccessSummary = z.object({
  signIns: count,
  failures: count,
  sessions: count,
  recentAccounts: count,
  failedSources: count,
  unusual: count,
  newClients: count,
  latestLogin: timestamp.nullable(),
  latestFailure: timestamp.nullable(),
  signedInAccounts: count,
});
export const InventoryInput = page.extend({ view: z.enum(["organizations", "spaces", "bots"]) });
export type InventoryFilter = z.infer<typeof InventoryInput>;
export const InventoryPage = z.object({
  rows: z.array(
    z.object({
      name: z.string(),
      parent: z.string().nullable(),
      createdAt: timestamp,
      members: count.nullable(),
      children: count,
    }),
  ),
  nextCursor: cursor.nullable(),
});
export const OperationsSnapshot = z.object({
  at: timestamp,
  host: z.object({ cpus: count, load: z.number().nullable(), totalBytes: count, freeBytes: count }),
  databaseBytes: count,
  connections: count,
  activeQueries: count,
  deadlocks: count,
  uptimeSeconds: count,
  jobs: z.object({ ready: count, scheduled: count, locked: count, exhausted: count }).nullable(),
  running: count,
  queued: count,
  failed: count,
  completed: count,
});
export const FinanceSnapshot = z.object({
  active: count,
  trial: count,
  overdue: count,
  cancelling: count,
  purchases: count,
  purchasedMicros: z.string().regex(/^\d+$/),
  pending: count,
});
export const DashboardAccountAction = z.discriminatedUnion("action", [
  z
    .object({ userId: Id, action: z.enum(["suspend", "reactivate", "revokeAll", "resetPassword"]) })
    .strict(),
  z
    .object({
      userId: Id,
      action: z.literal("revoke"),
      sessionRef: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
]);
export type DashboardAction = z.infer<typeof DashboardAccountAction>;
export const DashboardProfile = z.object({
  lastLogin: timestamp.nullable(),
  createdAt: timestamp,
  verified: z.boolean(),
  suspended: z.boolean(),
  canManage: z.boolean(),
  canReset: z.boolean(),
  directoryManaged: z.boolean(),
  methods: z.array(z.string()),
  bots: count,
  memberships: z.array(
    z.object({
      organization: z.string(),
      role: z.string(),
      subscription: z.string().nullable(),
      spaces: z.array(z.string()),
    }),
  ),
  sessions: HistoryPage,
});

export const DashboardAdoption = z.object({
  activeRoutines: count,
  failedRoutines: count,
  toolFailures: count,
  coachUsers: count,
  coachBots: count,
  coachActive: count,
  templates: z.array(z.object({ name: z.string(), total: count })),
  days: z.array(
    z.object({ date: z.string(), active: count, bots: count, routines: count, coach: count }),
  ),
});
export const DashboardSpend = z.object({
  paying: count,
  started: count,
  ended: count,
  unpriced: count,
  totalUsd: z.number(),
  hostedUsd: z.number(),
  bots: z.array(z.object({ name: z.string(), cost: z.number() })),
  accounts: z.array(z.object({ name: z.string(), cost: z.number() })),
});
export const DashboardRevenue = z.object({
  asOf: timestamp,
  payers: count,
  paidCents: count,
  reversedCents: count,
  excluded: count,
  failed: count,
  unavailable: z.boolean(),
});
