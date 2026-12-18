import { getLogger } from "@rakazo/logging";
import type { OrganizationDeletionDeps } from "./organization-deletion.js";
import { finishStalledOrganizationDeletions } from "./organization-deletion.js";

/** API-owned recovery also runs when jobs are handled by a separate worker. */
export function startOrganizationDeletionRecovery(
  deps: OrganizationDeletionDeps,
  signal: AbortSignal,
) {
  let pending: Promise<void> | undefined;
  const interval = setInterval(() => {
    if (signal.aborted || pending) return;
    pending = finishStalledOrganizationDeletions(deps, signal)
      .catch((error) => {
        if (!signal.aborted) getLogger().error("organization deletion recovery scan failed", error);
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
