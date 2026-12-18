import { t } from "@lingui/core/macro";
import type { RpcPath } from "@rakazo/contracts";
import type { RpcArgs } from "../api/api";
import { captureApiRequestContext, rpc } from "../api/api";
import { mobileRequestOwner } from "../api-request-owner";

/** Which copy a settings screen edits: the account's, or one Space's override. */
export type SettingsTarget = { scope: "account" } | { scope: "space"; spaceId: string };

export const ACCOUNT_SETTINGS: SettingsTarget = { scope: "account" };

/** A screen opened with a Space edits that Space's override; without one, the account's. */
export function settingsTarget(spaceId: string | string[] | undefined): SettingsTarget {
  return typeof spaceId === "string" && spaceId ? { scope: "space", spaceId } : ACCOUNT_SETTINGS;
}

/**
 * Calls for a settings screen. A Space override is sent to that Space even when another one is
 * selected, so its settings can be edited from the inbox's Space menu without switching.
 */
export function settingsRpc(target: SettingsTarget, owner?: string): typeof rpc {
  if (target.scope === "account" && owner === undefined) return rpc;
  const spaceId = target.scope === "space" ? target.spaceId : undefined;
  const checkOwner = () => {
    if (owner !== undefined && owner !== mobileRequestOwner())
      throw new Error(t`Something went wrong. Try again.`);
  };
  return async <P extends RpcPath>(proc: P, ...[body, options]: RpcArgs<P>) => {
    checkOwner();
    const requestContext = await captureApiRequestContext(spaceId);
    checkOwner();
    const answer = await rpc(
      proc,
      ...([
        body,
        { ...options, requestContext, ...(owner !== undefined && { skipSpaceAuthRecovery: true }) },
      ] as RpcArgs<P>),
    );
    checkOwner();
    return answer;
  };
}
