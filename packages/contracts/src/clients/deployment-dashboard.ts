import * as z from "zod";
import { SignupSurface } from "../account/signup-attribution.js";
import { Id } from "../ids.js";

export const DeploymentOverviewSchema = z.object({
  accounts: z.int().nonnegative(),
  spaces: z.int().nonnegative(),
  activeBots: z.int().nonnegative(),
  signupsEnabled: z.boolean(),
  signupRestrictionCount: z.int().nonnegative(),
  providers: z.array(z.object({ id: z.string(), label: z.string(), configured: z.boolean() })),
});
export type DeploymentOverview = z.infer<typeof DeploymentOverviewSchema>;

const AccountCursorSchema = z.object({ id: Id, createdAt: z.iso.datetime() });

export const DeploymentAccountsInputSchema = z.object({
  query: z.string().trim().max(160).optional(),
  cursor: AccountCursorSchema.optional(),
});
export type DeploymentAccountsInput = z.infer<typeof DeploymentAccountsInputSchema>;

export const DashboardSignupPolicySchema = z.object({
  signupsEnabled: z.boolean(),
  signupAllowlist: z.array(z.string()),
});
export const UpdateDashboardSignupPolicySchema = DashboardSignupPolicySchema.extend({
  signupAllowlist: z.array(z.string().max(254)).max(500),
});
export type DashboardSignupPolicy = z.infer<typeof DashboardSignupPolicySchema>;

export const DeploymentAccountsSchema = z.object({
  accounts: z.array(
    z.object({
      id: Id,
      name: z.string(),
      email: z.string(),
      emailVerified: z.boolean(),
      deactivated: z.boolean(),
      createdAt: z.iso.datetime(),
    }),
  ),
  nextCursor: AccountCursorSchema.nullable(),
});

const ConnectorFieldSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string(), label: z.string(), type: z.enum(["text", "password"]) }),
  z.object({
    id: z.string(),
    label: z.string(),
    type: z.literal("select"),
    defaultValue: z.string(),
    options: z.array(z.object({ value: z.string(), label: z.string() })),
  }),
]);
export type DashboardConnectorField = z.infer<typeof ConnectorFieldSchema>;
export const DashboardConnectorsSchema = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    configured: z.boolean(),
    fields: z.array(ConnectorFieldSchema),
  }),
);
export type DashboardConnector = z.infer<typeof DashboardConnectorsSchema>[number];
export const SaveDashboardConnectorSchema = z.strictObject({
  provider: z.string().max(100),
  fields: z
    .record(z.string().max(100), z.string().max(16384))
    .refine((fields) => Object.keys(fields).length <= 16, "Too many connector fields"),
});
export const DashboardAccountUsageInputSchema = z.object({ userId: Id });
const DashboardRunActivitySchema = z.object({
  user: z.int().nonnegative(),
  messaging: z.int().nonnegative(),
  routine: z.int().nonnegative(),
  webhook: z.int().nonnegative(),
});
export type DashboardRunActivity = z.infer<typeof DashboardRunActivitySchema>;
const UsageCountsSchema = z.object({
  calls: z.int().nonnegative(),
  accounts: z.int().nonnegative(),
  measuredCalls: z.int().nonnegative(),
});
const ModelUsageCountsSchema = UsageCountsSchema.extend({
  reportedTokens: z.int().nonnegative(),
});
const ModelUsageSourceSchema = z.enum([
  "taskilo",
  "customer",
  "credits",
  "operations",
  "unattributed",
]);
const VoiceUsageSourceSchema = z.enum(["taskilo", "customer"]);
const DashboardAiUsageSchema = z.object({
  models: z.array(
    ModelUsageCountsSchema.extend({
      source: ModelUsageSourceSchema,
      provider: z.string(),
      model: z.string(),
    }),
  ),
  modelSources: z.array(ModelUsageCountsSchema.extend({ source: ModelUsageSourceSchema })),
  voice: z.array(
    UsageCountsSchema.extend({
      source: VoiceUsageSourceSchema,
      provider: z.string(),
      model: z.string().nullable(),
      operation: z.enum(["live", "synthesize", "transcribe"]),
      unit: z.enum(["characters", "seconds", "tokens"]).nullable(),
      reportedUnits: z.number().nonnegative(),
    }),
  ),
  voiceSources: z.array(
    UsageCountsSchema.pick({ calls: true, accounts: true }).extend({
      source: VoiceUsageSourceSchema,
    }),
  ),
});
export type DashboardAiUsage = z.infer<typeof DashboardAiUsageSchema>;

export const DashboardAccountUsageSchema = z.object({
  usage: DashboardAiUsageSchema,
  runs: DashboardRunActivitySchema,
});

const ActivitySignupsSchema = z.object({ signups: z.int().nonnegative() });
export const DashboardActivitySchema = z.object({
  signups: z.int().nonnegative(),
  verifiedSignups: z.int().nonnegative(),
  dailySignups: z.array(ActivitySignupsSchema.extend({ date: z.iso.date() })),
  signupPlatforms: z.array(ActivitySignupsSchema.extend({ platform: SignupSurface.nullable() })),
  modelUsers: z.int().nonnegative(),
  modelCalls: z.int().nonnegative(),
  usage: DashboardAiUsageSchema,
  runs: DashboardRunActivitySchema,
});
export type DashboardActivity = z.infer<typeof DashboardActivitySchema>;

export const DashboardAiBillingSchema = z.object({
  billingConfigured: z.boolean(),
  creditPurchasesEnabled: z.boolean(),
  models: z.array(
    z.object({
      provider: z.string(),
      model: z.string(),
      isDefault: z.boolean(),
      connectionReady: z.boolean(),
      ratePerMillion: z.object({
        input: z.number(),
        output: z.number(),
        cacheRead: z.number(),
        cacheWrite: z.number(),
      }),
    }),
  ),
});
