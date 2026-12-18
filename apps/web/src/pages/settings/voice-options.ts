import type { VoiceCatalogEntry, VoiceInfo, VoiceModelInfo } from "@rakazo/contracts";

export function selectedProvider(
  catalog: VoiceCatalogEntry[],
  preferred: Array<string | null | undefined>,
): string {
  return preferred.find((id) => catalog.some((entry) => entry.id === id)) ?? catalog[0]?.id ?? "";
}

export const NO_VOICES: VoiceInfo[] = [];

export const NO_MODELS: VoiceModelInfo[] = [];

export const CONNECTION_FIELDS = [
  "speechModel",
  "baseUrl",
  "ttsModel",
  "sttModel",
  "sttBaseUrl",
  "transcriptionVocabulary",
] as const;

export type EditableField = "voiceId" | (typeof CONNECTION_FIELDS)[number];
