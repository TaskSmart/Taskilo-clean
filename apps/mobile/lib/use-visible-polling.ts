import { useTimeout } from "@rakazo/chat-ui/hooks";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** A visible side pane keeps refreshing even when the adjacent route owns focus. */
export function useVisiblePolling(
  task: () => Promise<void>,
  enabled: boolean,
  intervalMs: number,
  onStop?: () => void,
) {
  const [scheduled, schedule] = useState<(() => void) | null>(null);
  useTimeout(() => scheduled?.(), scheduled && enabled ? intervalMs : null, scheduled);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;

    const tick = async () => {
      try {
        if (AppState.currentState === "active") await task();
      } finally {
        if (!stopped)
          schedule(() => () => {
            if (!stopped) void bestEffort("use visible polling tick", tick());
          });
      }
    };
    void bestEffort("use visible polling tick", tick());
    return () => {
      stopped = true;
      schedule(null);
      onStop?.();
    };
  }, [task, enabled, intervalMs, onStop]);
}
