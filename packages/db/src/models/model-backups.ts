import type { ModelBackupChoice } from "@rakazo/contracts";
import type { PrismaClient } from "../database/client.js";
import { appliedModelRole, updateModelRole } from "./model-roles.js";

type Scope = { userId: string; spaceId: string };

/** Existing backup endpoints edit the applied main role's fallback list. */
export async function listSpaceBackupModels(
  prisma: PrismaClient,
  scope: Scope,
): Promise<ModelBackupChoice[]> {
  return (await appliedModelRole(prisma, scope, "main")).backups;
}

export async function replaceSpaceBackupModels(
  prisma: PrismaClient,
  scope: Scope,
  models: ModelBackupChoice[],
): Promise<void> {
  await updateModelRole(prisma, scope, "main", { backups: models });
}
