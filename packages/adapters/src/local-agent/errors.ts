import type { LocalAgentErrorCode } from "@rakazo/contracts/local-agent";
import { LocalAgentErrorCodeSchema } from "@rakazo/contracts/local-agent";

export interface LocalAgentErrorClassification {
  category:
    | "cli"
    | "bridge"
    | "host"
    | "authentication"
    | "folder"
    | "policy"
    | "cancellation"
    | "interruption";
  recovery:
    | "install"
    | "update"
    | "sign_in"
    | "choose_folder"
    | "wait_for_host"
    | "fresh_session"
    | "new_turn"
    | "review_policy"
    | "none";
  /** Even repairable errors never authorize automatic replay of a mutating turn. */
  automaticReplay: false;
}
type Classification = Omit<LocalAgentErrorClassification, "automaticReplay">;
const classifications: Record<LocalAgentErrorCode, Classification> = {
  cli_missing: { category: "cli", recovery: "install" },
  cli_non_executable: { category: "cli", recovery: "install" },
  cli_incompatible: { category: "cli", recovery: "update" },
  cli_error: { category: "cli", recovery: "new_turn" },
  cli_crashed: { category: "cli", recovery: "new_turn" },
  bridge_error: { category: "bridge", recovery: "new_turn" },
  host_offline: { category: "host", recovery: "wait_for_host" },
  authentication_required: { category: "authentication", recovery: "sign_in" },
  folder_unavailable: { category: "folder", recovery: "choose_folder" },
  folder_denied: { category: "folder", recovery: "choose_folder" },
  policy_denied: { category: "policy", recovery: "review_policy" },
  approval_expired: { category: "policy", recovery: "new_turn" },
  session_missing: { category: "cli", recovery: "fresh_session" },
  startup_timeout: { category: "cli", recovery: "new_turn" },
  inactivity_timeout: { category: "cli", recovery: "new_turn" },
  cancellation_timeout: { category: "cancellation", recovery: "none" },
  protocol_error: { category: "bridge", recovery: "update" },
  output_limit: { category: "bridge", recovery: "new_turn" },
  interrupted: { category: "interruption", recovery: "new_turn" },
  user_cancelled: { category: "cancellation", recovery: "none" },
};
export function classifyLocalAgentError(code: LocalAgentErrorCode): LocalAgentErrorClassification {
  const parsed = LocalAgentErrorCodeSchema.safeParse(code);
  if (!parsed.success) throw new Error("Unknown local-agent error code");
  return { ...classifications[parsed.data], automaticReplay: false };
}
