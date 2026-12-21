import type { SettingsScope } from "@rakazo/contracts";

import type { PrismaClient } from "../database/client.js";

import { lockSpaceSettings, settingsTarget } from "../spaces/space-settings.js";

import { newestCredentialOrder } from "./model-credentials.js";

export const newestVoiceCredentialOrder = newestCredentialOrder;

type VoiceCredentialScope = {
  userId: string;
  spaceId: string;
  scope?: SettingsScope;
};

type VoiceClient = Pick<
  PrismaClient,
  "spaceVoicePreference" | "userVoicePreference" | "spaceSettingOverride"
>;

type VoiceWriteClient = VoiceClient & Pick<PrismaClient, "$queryRaw" | "userVoiceCredential">;

/** All voice writes take the same membership/owner locks as override transitions. */
export async function lockVoiceSettings(
  tx: Pick<PrismaClient, "$queryRaw">,
  scope: VoiceCredentialScope,
) {
  await lockSpaceSettings(tx, scope);
  const users = await tx.$queryRaw<
    Array<{
      locked: number;
    }>
  >`SELECT 1 AS locked FROM "user" WHERE "id" = ${scope.userId} FOR UPDATE`;
  if (users.length !== 1) throw new Error("Settings owner not found");
}

export async function listAppliedVoicePreferences(
  prisma: VoiceClient,
  scope: VoiceCredentialScope,
) {
  const target = await settingsTarget(prisma, scope, "voice", scope.scope);
  const common = { userId: scope.userId };
  const include = { credential: true } as const;
  const orderBy = [{ isDefault: "desc" }, { updatedAt: "desc" }, { credentialId: "desc" }] as const;
  return target === "space"
    ? prisma.spaceVoicePreference.findMany({
        where: { ...common, spaceId: scope.spaceId },
        include,
        orderBy: [...orderBy],
      })
    : prisma.userVoicePreference.findMany({ where: common, include, orderBy: [...orderBy] });
}

export async function findAppliedVoicePreference(
  prisma: VoiceClient,
  scope: VoiceCredentialScope,
  credentialId: string,
) {
  const target = await settingsTarget(prisma, scope, "voice", scope.scope);
  return target === "space"
    ? prisma.spaceVoicePreference.findUnique({
        where: {
          spaceId_userId_credentialId: {
            spaceId: scope.spaceId,
            userId: scope.userId,
            credentialId,
          },
        },
      })
    : prisma.userVoicePreference.findUnique({
        where: { userId_credentialId: { userId: scope.userId, credentialId } },
      });
}

/** Saves to the applied copy, keeping a provider's saved model/voice without switching it unless asked. */
export async function saveAppliedVoicePreference(
  tx: VoiceWriteClient,
  scope: VoiceCredentialScope,
  credentialId: string,
  data: {
    voiceId?: string;
    speechModel?: string | null;
    isDefault?: boolean;
  },
) {
  await lockVoiceSettings(tx, scope);
  const credential = await tx.userVoiceCredential.findFirst({
    where: { id: credentialId, userId: scope.userId },
  });
  if (!credential) throw new Error("Voice connection not found");
  const target = await settingsTarget(tx, scope, "voice", scope.scope);
  const owner = { userId: scope.userId };
  const updates = { ...data };
  if (target === "space") {
    const member = { ...owner, spaceId: scope.spaceId };
    if (data.isDefault)
      await tx.spaceVoicePreference.updateMany({
        where: { ...member, isDefault: true, credentialId: { not: credentialId } },
        data: { isDefault: false },
      });
    return tx.spaceVoicePreference.upsert({
      where: { spaceId_userId_credentialId: { ...member, credentialId } },
      create: { ...member, credentialId, ...updates },
      update: updates,
    });
  }
  if (data.isDefault)
    await tx.userVoicePreference.updateMany({
      where: { ...owner, isDefault: true, credentialId: { not: credentialId } },
      data: { isDefault: false },
    });
  return tx.userVoicePreference.upsert({
    where: { userId_credentialId: { ...owner, credentialId } },
    create: { ...owner, credentialId, ...updates },
    update: updates,
  });
}

/** Existing clients select the voice in the applied account/Space settings. */
export async function selectSpaceVoicePreference(
  tx: VoiceWriteClient,
  scope: VoiceCredentialScope,
  credentialId: string,
  voiceId: string,
  speechModel?: string | null,
) {
  return saveAppliedVoicePreference(tx, scope, credentialId, {
    voiceId,
    isDefault: true,
    ...(speechModel === undefined ? {} : { speechModel }),
  });
}

/** The voice copy a call acts on: the account's, or the Space's override. */
export type VoiceTarget = VoiceCredentialScope & {
  scope: SettingsScope;
};

type VoicePreferenceClient = Pick<PrismaClient, "spaceVoicePreference" | "userVoicePreference">;

/** The copy that applies in the Space, unless the caller names one. */
export async function voicePreferenceTarget(
  prisma: Pick<PrismaClient, "spaceSettingOverride">,
  scope: VoiceCredentialScope,
  requested?: SettingsScope,
): Promise<VoiceTarget> {
  const { userId, spaceId } = scope;
  return { userId, spaceId, scope: await settingsTarget(prisma, scope, "voice", requested) };
}

export function listVoicePreferences(prisma: VoicePreferenceClient, target: VoiceTarget) {
  const include = { credential: true } as const;
  return target.scope === "account"
    ? prisma.userVoicePreference.findMany({ where: { userId: target.userId }, include })
    : prisma.spaceVoicePreference.findMany({
        where: { userId: target.userId, spaceId: target.spaceId },
        include,
      });
}

export function findVoicePreference(
  prisma: VoicePreferenceClient,
  target: VoiceTarget,
  credentialId: string,
) {
  return target.scope === "account"
    ? prisma.userVoicePreference.findUnique({
        where: { userId_credentialId: { userId: target.userId, credentialId } },
      })
    : prisma.spaceVoicePreference.findUnique({
        where: {
          spaceId_userId_credentialId: {
            spaceId: target.spaceId,
            userId: target.userId,
            credentialId,
          },
        },
      });
}

/**
 * Saves a connection's choice in the copy; omitted fields keep what is saved. `isDefault`
 * also takes the default from the copy's other connections, so speak and transcribe use it.
 */
export async function saveVoicePreference(
  prisma: VoicePreferenceClient,
  target: VoiceTarget,
  credentialId: string,
  data: {
    voiceId?: string;
    speechModel?: string | null;
    isDefault?: true;
  },
) {
  if (data.isDefault) {
    const others = { isDefault: true, credentialId: { not: credentialId } };
    if (target.scope === "account") {
      await prisma.userVoicePreference.updateMany({
        where: { ...others, userId: target.userId },
        data: { isDefault: false },
      });
    } else {
      await prisma.spaceVoicePreference.updateMany({
        where: { ...others, userId: target.userId, spaceId: target.spaceId },
        data: { isDefault: false },
      });
    }
  }
  return target.scope === "account"
    ? prisma.userVoicePreference.upsert({
        where: { userId_credentialId: { userId: target.userId, credentialId } },
        create: { userId: target.userId, credentialId, ...data },
        update: data,
      })
    : prisma.spaceVoicePreference.upsert({
        where: {
          spaceId_userId_credentialId: {
            spaceId: target.spaceId,
            userId: target.userId,
            credentialId,
          },
        },
        create: { spaceId: target.spaceId, userId: target.userId, credentialId, ...data },
        update: data,
      });
}

/** Makes a connection and voice the copy's default. Omitted speechModel keeps the saved one. */
export function selectVoicePreference(
  prisma: VoicePreferenceClient,
  target: VoiceTarget,
  credentialId: string,
  voiceId: string,
  speechModel?: string | null,
) {
  return saveVoicePreference(prisma, target, credentialId, {
    voiceId,
    speechModel,
    isDefault: true,
  });
}

function withVoicePreference<
  T extends {
    credential: {
      id: string;
      userId: string;
      provider: string;
      secretId: string;
      createdAt: Date;
      updatedAt: Date;
    };
    isDefault: boolean;
    voiceId: string;
    speechModel: string | null;
  },
>(preference: T) {
  return {
    ...preference.credential,
    isDefault: preference.isDefault,
    voiceId: preference.voiceId,
    speechModel: preference.speechModel ?? "",
  };
}

export async function findDefaultVoiceCredential(
  prisma: VoiceReadClient,
  scope: VoiceCredentialScope,
  requested?: SettingsScope,
) {
  const target = await voicePreferenceTarget(prisma, scope, requested);
  const preference = await findPreferenceWithCredential(prisma, target, { isDefault: true });
  return preference ? withVoicePreference(preference) : null;
}

export function findNewestUserVoiceCredential(
  prisma: Pick<PrismaClient, "userVoiceCredential">,
  userId: string,
  provider: string,
) {
  return prisma.userVoiceCredential.findFirst({
    where: { userId, provider },
    orderBy: newestVoiceCredentialOrder,
  });
}

export async function findVoiceCredential(
  prisma: VoiceReadClient,
  scope: VoiceCredentialScope,
  provider: string,
  requested?: SettingsScope,
) {
  const target = await voicePreferenceTarget(prisma, scope, requested);
  const preference = await findPreferenceWithCredential(prisma, target, {
    credential: { provider },
  });
  if (preference) return withVoicePreference(preference);
  const credential = await findNewestUserVoiceCredential(prisma, scope.userId, provider);
  return credential ? { ...credential, isDefault: false, voiceId: "", speechModel: "" } : null;
}

type VoiceReadClient = VoicePreferenceClient &
  Pick<PrismaClient, "spaceSettingOverride" | "userVoiceCredential">;

type PreferenceFilter = { isDefault?: boolean; credential?: { provider: string } };

function findPreferenceWithCredential(
  prisma: VoicePreferenceClient,
  target: VoiceTarget,
  where: PreferenceFilter,
) {
  const include = { credential: true } as const;
  const orderBy = [
    { isDefault: "desc" as const },
    { updatedAt: "desc" as const },
    { credentialId: "desc" as const },
  ];
  return target.scope === "account"
    ? prisma.userVoicePreference.findFirst({
        where: { ...where, userId: target.userId },
        include,
        orderBy,
      })
    : prisma.spaceVoicePreference.findFirst({
        where: { ...where, userId: target.userId, spaceId: target.spaceId },
        include,
        orderBy,
      });
}
