import { ORPCError } from "@orpc/server";

import type { AdapterContext, SecretStore } from "@rakazo/adapter-kit";

import {
  modelConnectionVoiceSecret,
  OPENAI_COMPATIBLE_VOICE_PROVIDER_ID,
  openAiCompatibleVoiceServer,
  serializeOpenAiCompatibleVoiceSecret,
  voiceCatalogEntry,
} from "@rakazo/adapters";

import type { Actor, VoiceCredential, VoiceStatus } from "@rakazo/contracts";

import { ConnectionSetupError } from "@rakazo/contracts";

import { ClientError } from "@rakazo/core";

import type { PrismaClient } from "@rakazo/db";

import type { DeploymentVoice } from "../voice/deployment-config.js";

import type { SpeechSummary } from "./speech-summary.js";

export interface VoiceDeps {
  prisma: PrismaClient;

  secrets: SecretStore;

  env?: {
    mcpAllowPrivateEndpoint?: boolean;
    deploymentVoice?: DeploymentVoice;
  };

  speechSummary?: SpeechSummary;
}

export function voiceContext(
  actor: Pick<Actor, "userId" | "spaceId">,
  signal?: AbortSignal,
): AdapterContext {
  return {
    operationId: "voice",
    traceId: "voice",
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal: signal ?? new AbortController().signal,
  };
}

export function catalogEntry(provider: string) {
  return voiceCatalogEntry(provider);
}

export function toVoiceStatus(
  cred: {
    provider: string;
    voiceId: string;
  } | null,
): VoiceStatus {
  const entry = cred ? catalogEntry(cred.provider) : undefined;
  return {
    configured: Boolean(cred),
    ready: Boolean(cred?.voiceId),
    transcribe: Boolean(entry?.transcribe && cred),
    provider: cred?.provider ?? null,
    voiceId: cred?.voiceId ?? "",
  };
}

export function toVoiceCredential(row: {
  id: string;
  provider: string;
  isDefault: boolean;
  voiceId: string;
  speechModel?: string | null;
  server?: ReturnType<typeof openAiCompatibleVoiceServer>;
  /** False when the connection uses the account's model connection instead of a key. */
  hasKey?: boolean;
  modelCredentialId?: string;
}): VoiceCredential {
  return {
    id: row.id,
    provider: row.provider,
    hasKey: row.hasKey ?? true,
    ...(row.modelCredentialId ? { modelCredentialId: row.modelCredentialId } : {}),
    isDefault: row.isDefault,
    voiceId: row.voiceId,
    speechModel: row.speechModel ?? "",
    transcribe: Boolean(catalogEntry(row.provider)?.transcribe),
    endpoint: row.server?.endpoint ?? "",
    sttEndpoint: row.server?.sttEndpoint ?? "",
    ttsModel: row.server?.ttsModel ?? "",
    sttModel: row.server?.sttModel ?? "",
    ...(row.server?.transcriptionVocabulary
      ? { transcriptionVocabulary: row.server.transcriptionVocabulary }
      : {}),
  };
}

/**
 * A self-hosted connection's editable settings, read from its secret. Undefined for
 * hosted providers and for a secret that cannot be read, which still lists the connection.
 */
export async function voiceCredentialServer(
  deps: VoiceDeps,
  actor: Actor,
  row: {
    provider: string;
    secretId: string;
  },
) {
  if (row.provider !== OPENAI_COMPATIBLE_VOICE_PROVIDER_ID) return undefined;
  try {
    const secret = await deps.prisma.secret.findFirst({
      where: { id: row.secretId, userId: actor.userId, spaceId: null },
    });
    if (!secret) return undefined;
    return openAiCompatibleVoiceServer(await deps.secrets.load(secret.ciphertext, secret.id));
  } catch {
    // Reconnecting replaces an unreadable secret.
    return undefined;
  }
}

/**
 * The secret to store. Hosted providers keep the bare key, or a marker to use the account's
 * model connection when the provider can and no key was given; a self-hosted server stores
 * its base URL, optional key, and model ids, validated like model connections.
 */
export function voiceCredentialPlaintext(input: {
  provider: string;
  plaintext: string;
  baseUrl?: string;
  sttBaseUrl?: string;
  sttApiKey?: string;
  ttsModel?: string;
  sttModel?: string;
  transcriptionVocabulary?: string;
  /** The stored secret for this provider; blank fields keep its key and models. */
  previousPlaintext?: string;
  allowPrivateEndpoint?: boolean;
  /** With no key, the account's model connection to use; omitted uses the preferred one. */
  modelCredentialId?: string;
}): string {
  if (voiceCatalogEntry(input.provider)?.keyless) {
    // The credential row is what selects the provider; it has no key to keep.
    return input.provider;
  }
  if (input.provider !== OPENAI_COMPATIBLE_VOICE_PROVIDER_ID) {
    const key = input.plaintext.trim();
    if (!key && voiceCatalogEntry(input.provider)?.modelConnection) {
      return modelConnectionVoiceSecret(input.modelCredentialId);
    }
    if (key.length < 8) {
      throw new ORPCError("BAD_REQUEST", { message: "Enter an API key." });
    }
    return input.plaintext;
  }
  try {
    return serializeOpenAiCompatibleVoiceSecret(
      {
        baseUrl: input.baseUrl ?? "",
        sttBaseUrl: input.sttBaseUrl,
        apiKey: input.plaintext,
        sttApiKey: input.sttApiKey,
        ttsModel: input.ttsModel,
        sttModel: input.sttModel,
        transcriptionVocabulary: input.transcriptionVocabulary,
      },
      input.previousPlaintext,
      { allowPrivate: input.allowPrivateEndpoint },
    );
  } catch (error) {
    if (error instanceof ConnectionSetupError) throw new ClientError("BAD_REQUEST", error.message);
    throw error;
  }
}
