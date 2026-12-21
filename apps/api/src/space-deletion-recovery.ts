import { getLogger } from "@rakazo/logging";
import type { SpaceDeletionDeps } from "./spaces/space-deletion.js";
import { finishStalledSpaceDeletions } from "./spaces/space-deletion.js";

/** API-owned recovery also runs when jobs are handled by a separate worker. */
export function startSpaceDeletionRecovery(deps: SpaceDeletionDeps, signal: AbortSignal) {
  let pending: Promise<void> | undefined;
  const interval = setInterval(() => {
    if (signal.aborted || pending) return;
    pending = finishStalledSpaceDeletions(deps, signal)
      .catch((error) => {
        if (!signal.aborted)
          getLogger().error("Space content deletion recovery scan failed", error);
      })
      .finally(() => {
        pending = undefined;
      });
  }, 60_000);
  interval.unref();
  const clear = () => clearInterval(interval);
  signal.addEventListener("abort", clear, { once: true });
  if (signal.aborted) clear();
  return async () => {
    clear();
    signal.removeEventListener("abort", clear);
    await pending;
  };
}
