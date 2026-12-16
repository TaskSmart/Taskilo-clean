import { z } from "zod";
import type { ThinkingLevel } from "../ids.js";
import { Id, ThinkingLevelSchema } from "../ids.js";
import type { ModelBackupChoice, ModelCatalogEntry, ModelCredential } from "./model-connections.js";
import {
  ModelBackupChoiceSchema,
  modelChoiceListSchema,
  OPENAI_COMPATIBLE_PROVIDER_ID,
} from "./model-connections.js";

/** Add purposes here; connections, persistence, pickers and backups stay shared. */
export const ModelRoleSchema = z.enum(["main", "approval", "computer"]);
export type ModelRole = z.infer<typeof ModelRoleSchema>;
export const ModelRoleChoiceSchema = ModelBackupChoiceSchema.extend({
  thinkingLevel: ThinkingLevelSchema.nullable().optional(),
  /** The connection this row runs on; omitted rows use the provider's connection or the deployment's. */
  credentialId: Id.optional(),
  creditOfferingId: Id.optional(),
}).refine(
  (choice) => !(choice.credentialId && choice.creditOfferingId),
  "Choose one funding connection",
);
export type ModelRoleChoice = z.infer<typeof ModelRoleChoiceSchema>;
export const ModelRoleSettingsSchema = z.object({
  primary: ModelRoleChoiceSchema.nullable(),
  backups: modelChoiceListSchema(ModelRoleChoiceSchema),
});
export type ModelRoleSettings = z.infer<typeof ModelRoleSettingsSchema>;
export const ModelRoleUpdateSchema = ModelRoleSettingsSchema.partial();
/** A member's choices plus what the deployment runs when they chose no model. */
export const ModelRoleViewSchema = ModelRoleSettingsSchema.extend({
  deploymentPrimary: ModelRoleChoiceSchema.nullable().optional(),
  /** The deployment pays for `deploymentPrimary`, so a member who keeps it is not charged. */
  deploymentIncluded: z.boolean().optional(),
  /** Main role only: whether the model that runs reads images on the connection runs use. */
  seesImages: z.boolean().optional(),
});
export type ModelRoleView = z.infer<typeof ModelRoleViewSchema>;

export function modelSupportsRole(entry: ModelCatalogEntry, role: ModelRole): boolean {
  if (role === "approval") return true;
  return entry.protocol !== "decisions" && (role !== "computer" || entry.images !== false);
}

export function modelRoleModelKey(choice: ModelBackupChoice): string {
  return JSON.stringify([choice.provider, choice.modelId]);
}

/** Compatible connections can advertise different reasoning levels for the same model name. */
export function modelRoleThinkingLevels(
  catalog: ModelCatalogEntry[],
  credentials: ModelCredential[],
  choice: ModelRoleChoice | null,
): ThinkingLevel[] {
  if (!choice) return [];
  const connection = credentials.find((row) => row.id === choice.credentialId);
  if (connection?.provider === OPENAI_COMPATIBLE_PROVIDER_ID) {
    if (connection.thinkingLevels) return connection.thinkingLevels;
    if (connection.reasoning !== undefined)
      return connection.reasoning ? [...ThinkingLevelSchema.options] : [];
  }
  const entry = catalog.find(
    (row) => row.provider === choice.provider && row.id === choice.modelId,
  );
  return entry?.thinkingLevels ?? (entry?.reasoning ? [...ThinkingLevelSchema.options] : []);
}
