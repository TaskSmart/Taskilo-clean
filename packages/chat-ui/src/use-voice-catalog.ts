import type { VoiceInfo } from "@rakazo/contracts";
import { APP_LOCALE_LABELS } from "@rakazo/core/ui-locale";
import { useCallback, useEffect, useRef, useState } from "react";

export function voiceLanguages(all: string) {
  return [
    { value: "", label: all },
    ...Object.entries(APP_LOCALE_LABELS).map(([value, label]) => ({ value, label })),
  ];
}

/** The filter belongs to this view. It must never change the saved voice. */
export function useVoiceCatalog(provider: string, voiceId: string, initial?: VoiceInfo[]) {
  const [list, setList] = useState({ provider, voices: initial ?? [], language: "" });
  const [filtering, setFiltering] = useState(false);
  const revision = useRef(0);
  const requested = useRef({ provider, language: "" });
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  const clearVoices = useCallback(() => {
    revision.current++;
    requested.current = { provider: "", language: "" };
    setFiltering(false);
    setList({ provider: "", voices: [], language: "" });
  }, []);
  const readVoices = useCallback(
    async (next: string, read: (language: string) => Promise<VoiceInfo[]>, filter?: string) => {
      const id = ++revision.current;
      const previous = requested.current;
      const language = filter ?? (previous.provider === next ? previous.language : "");
      requested.current = { provider: next, language };
      setFiltering(filter !== undefined);
      try {
        const voices = await read(language);
        if (id !== revision.current) return;
        setList({ provider: next, voices, language });
        return voices;
      } catch (error) {
        if (id !== revision.current) return;
        requested.current = previous;
        throw error;
      } finally {
        if (id === revision.current) setFiltering(false);
      }
    },
    [],
  );
  const voices = provider === list.provider ? list.voices : [];
  const language = provider === list.provider ? list.language : "";
  const options =
    voiceId && (language || !voices.length) && !voices.some((v) => v.id === voiceId)
      ? [{ id: voiceId, label: voiceId }, ...voices]
      : voices;
  return { voices, options, language, filtering, readVoices, clearVoices };
}
