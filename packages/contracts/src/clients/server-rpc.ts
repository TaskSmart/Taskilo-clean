import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import {
  DeploymentModelSettingsSchema,
  DeploymentModelUpdateSchema,
} from "../models/deployment-model.js";
import {
  DashboardAccountUsageInputSchema,
  DashboardAccountUsageSchema,
  DashboardActivitySchema,
  DashboardAiBillingSchema,
  DashboardConnectorsSchema,
  DashboardSignupPolicySchema,
  DeploymentAccountsInputSchema,
  DeploymentAccountsSchema,
  DeploymentOverviewSchema,
  SaveDashboardConnectorSchema,
  UpdateDashboardSignupPolicySchema,
} from "./deployment-dashboard.js";
import {
  AccessSummary,
  DashboardAccountAction,
  DashboardAdoption,
  DashboardGrantSchema,
  DashboardPresence,
  DashboardProfile,
  DashboardRevenue,
  DashboardSpend,
  FinanceSnapshot,
  HistoryInput,
  HistoryPage,
  InventoryInput,
  InventoryPage,
  OperationsSnapshot,
} from "./management.js";
import {
  DeploymentSettingsSchema,
  ServerUpdateCheckSchema,
  ServerUpdateRequestSchema,
  ServerUpdateRunSchema,
  ServerUpdateStatusSchema,
} from "./server-updates.js";

export const serverRpc = {
  adminDashboard: {
    adoption: oc.output(DashboardAdoption),
    spend: oc.output(DashboardSpend),
    revenue: oc.output(DashboardRevenue),
    profile: oc.input(DashboardAccountUsageInputSchema).output(DashboardProfile),
    accountAction: oc.input(DashboardAccountAction).output(z.object({ ok: z.literal(true) })),
    history: oc.input(HistoryInput).output(HistoryPage),
    presence: oc.output(DashboardPresence),
    accessSummary: oc.output(AccessSummary),
    inventory: oc.input(InventoryInput).output(InventoryPage),
    operations: oc.output(OperationsSnapshot),
    finance: oc.output(FinanceSnapshot),
    administrators: oc.output(
      z.array(z.object({ userId: Id, email: z.email(), role: DashboardGrantSchema })),
    ),
    addAdministrator: oc
      .input(
        z.object({
          email: z.string().trim().pipe(z.email()),
          role: DashboardGrantSchema.optional(),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    removeAdministrator: oc
      .input(z.object({ userId: Id }))
      .output(z.object({ ok: z.literal(true) })),
    overview: oc.output(DeploymentOverviewSchema),
    accounts: oc.input(DeploymentAccountsInputSchema).output(DeploymentAccountsSchema),
    accountUsage: oc.input(DashboardAccountUsageInputSchema).output(DashboardAccountUsageSchema),
    activity: oc.output(DashboardActivitySchema),
    connectors: oc.output(DashboardConnectorsSchema),
    saveConnector: oc.input(SaveDashboardConnectorSchema).output(z.object({ ok: z.literal(true) })),
    modelSettings: oc.output(
      DeploymentModelSettingsSchema.extend({
        serverDefault: z.object({ providerName: z.string(), modelName: z.string() }).nullable(),
      }),
    ),
    updateModelSettings: oc
      .input(DeploymentModelUpdateSchema)
      .output(DeploymentModelSettingsSchema),
    aiBilling: oc.output(DashboardAiBillingSchema),
    signupPolicy: oc.output(DashboardSignupPolicySchema),
    updateSignupPolicy: oc
      .input(UpdateDashboardSignupPolicySchema)
      .output(DashboardSignupPolicySchema),
  },
  deployment: {
    get: oc.output(DeploymentSettingsSchema),
    update: oc
      .input(
        z.object({
          signupsEnabled: z.boolean().optional(),
          signupAllowlist: z.array(z.string()).optional(),
          computerHost: z.enum(["docker", "this-mac"]).nullable().optional(),
        }),
      )
      .output(DeploymentSettingsSchema),
  },
  /**
   * Deployment-owner product updates. When the Compose updater sidecar is reachable, these proxy
   * to its `/state` `/plan` `/apply` contract. Rollback stays on the sidecar for ops only and is
   * not exposed here. Never git-fetch from the API process.
   */
  updater: {
    status: oc.output(ServerUpdateStatusSchema),
    check: oc.input(ServerUpdateRequestSchema).output(ServerUpdateCheckSchema),
    apply: oc.input(ServerUpdateRequestSchema).output(ServerUpdateRunSchema),
  },
};
