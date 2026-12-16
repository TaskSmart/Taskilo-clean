import { bestEffort } from "@rakazo/logging/best-effort";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import type { DropLimits, DropPayload } from "./file-drop";
import { addDropTarget, releaseDroppedFile } from "./file-drop";

export function useFileDrop(
  key: string | null,
  handler: (payload: DropPayload) => void,
  limits: DropLimits,
): void {
  const latest = useRef({ key, handler });
  latest.current = { key, handler };
  const latestLimits = useRef(limits);
  latestLimits.current = limits;
  const registration = useRef<ReturnType<typeof addDropTarget> | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (key === null) return;
      const target = addDropTarget(
        key,
        (payload) => {
          if (latest.current.key === key) latest.current.handler(payload);
          else
            for (const file of payload.files) {
              if (file.uri)
                void bestEffort("use file drop release dropped file", releaseDroppedFile(file.uri));
            }
        },
        latestLimits.current,
      );
      registration.current = target;
      return () => {
        target();
        registration.current = null;
      };
    }, [key]),
  );
  useEffect(() => {
    registration.current?.update(limits);
  }, [limits.enabled, limits.maxBytes, limits.maxFiles]);
}
