import type { LocalAgentPresence } from "@rakazo/contracts";
import {
  LOCAL_AGENT_PROTOCOL_VERSION,
  LocalAgentClientEnvelopeSchema,
  LocalAgentPresenceSchema,
  LocalAgentRunStateSchema,
  LocalAgentRuntimeIdSchema,
} from "@rakazo/contracts";
import type { LocalAgentClient, LocalAgentRunView } from "./local-agent";

export const LOCAL_AGENT_API_PATH = "/api/v1/local-agent";
export class LocalAgentHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super("Local agent request failed");
  }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid local agent response");
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !value.length) throw new Error("Invalid local agent identifier");
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Invalid local agent list");
  return value;
}
function runView(value: unknown): LocalAgentRunView {
  const run = record(value);
  return {
    id: identifier(run.runId),
    hostId: identifier(run.hostId),
    runtimeId: LocalAgentRuntimeIdSchema.parse(run.runtimeId),
    folderGrantId: identifier(run.folderGrantId),
    state: LocalAgentRunStateSchema.parse(run.state),
    sequence: typeof run.lastEventSequence === "number" ? run.lastEventSequence : 0,
    errorCode: typeof run.error === "string" ? run.error : undefined,
    cancellationRequested:
      run.cancellationRequested === true || typeof run.cancelRequestedAt === "string",
    output: typeof run.output === "string" ? run.output : "",
    approvals: array(run.approvals ?? []).map((value) => {
      const approval = record(value);
      if (
        typeof approval.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(approval.expiresAt))
      )
        throw new Error("Invalid approval expiry");
      if (
        approval.decision !== null &&
        approval.decision !== "allow" &&
        approval.decision !== "deny"
      )
        throw new Error("Invalid approval decision");
      return {
        id: identifier(approval.id),
        summary: identifier(approval.summary),
        expiresAt: approval.expiresAt,
        decision: approval.decision,
      };
    }),
  };
}

/** REST translation shared by web and mobile; injected transport owns account authentication. */
export function createLocalAgentHttpClient(deps: {
  request(path: string, input?: { method: "POST"; body?: unknown }): Promise<unknown>;
  identity(): Promise<{ userId: string; spaceId: string }>;
  runIds(target: { botId: string; conversationId: string }): Promise<string[]>;
  newRunId(): string;
}): LocalAgentClient {
  // Account/space scoped, memory-only IDs preserve a just-accepted run while thread sync catches up.
  const started = new Map<string, string>();
  const stopping = new Set<string>();
  const key = (actor: { userId: string; spaceId: string }, threadId: string) =>
    `${actor.userId}:${actor.spaceId}:${threadId}`;
  const getRun = async (runId: string) => {
    const run = runView(await deps.request(`/runs/${encodeURIComponent(runId)}`));
    if (stopping.has(run.id)) run.cancellationRequested = true;
    return run;
  };
  return {
    async hosts(): Promise<LocalAgentPresence[]> {
      const body = record(await deps.request("/devices"));
      return array(body.devices).map((host) => LocalAgentPresenceSchema.parse(host));
    },
    async folders({ hostId, botId }) {
      const body = record(await deps.request(`/devices/${encodeURIComponent(hostId)}/grants`));
      return array(body.grants)
        .map(record)
        .filter((grant) => !botId || grant.botId === botId)
        .map((grant) => ({
          id: identifier(grant.id),
          hostId,
          displayName: identifier(grant.displayName),
          // Full local paths are deliberately absent from the server's public grant DTO.
          displayPath: typeof grant.displayPath === "string" ? grant.displayPath : "",
          revokedAt: null,
        }));
    },
    async runs(target) {
      const actor = await deps.identity();
      const known = started.get(key(actor, target.conversationId));
      const ids = [...new Set([...(known ? [known] : []), ...(await deps.runIds(target))])];
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            return await getRun(id);
          } catch (error) {
            if (error instanceof LocalAgentHttpError && error.status === 404) return null;
            throw error;
          }
        }),
      );
      return results.filter((run): run is LocalAgentRunView => !!run);
    },
    async start(input) {
      const actor = await deps.identity();
      const runId = deps.newRunId();
      const frame = LocalAgentClientEnvelopeSchema.parse({
        protocolVersion: LOCAL_AGENT_PROTOCOL_VERSION,
        deviceId: input.hostId,
        runId,
        sequence: 1,
        timestamp: new Date().toISOString(),
        type: "run.start",
        payload: {
          scope: {
            accountId: actor.userId,
            workspaceId: actor.spaceId,
            botId: input.botId,
            conversationId: input.conversationId,
            hostId: input.hostId,
            runtimeId: input.runtimeId,
            folderGrantId: input.folderGrantId,
            runId,
          },
          prompt: input.prompt,
          policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
        },
      });
      const run = runView(await deps.request("/runs", { method: "POST", body: frame }));
      started.set(key(actor, input.conversationId), run.id);
      return run;
    },
    async cancel({ runId }) {
      const result = await deps.request(`/runs/${encodeURIComponent(runId)}/cancel`, {
        method: "POST",
      });
      stopping.add(runId);
      return result;
    },
    approve: ({ runId, approvalId, decision }) =>
      deps.request(
        `/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(approvalId)}`,
        { method: "POST", body: { decision } },
      ),
    revokeFolder: ({ hostId, folderGrantId }) =>
      deps.request(
        `/devices/${encodeURIComponent(hostId)}/grants/${encodeURIComponent(folderGrantId)}/revoke`,
        { method: "POST" },
      ),
    freshSession: ({ conversationId }) =>
      deps.request(`/sessions/${encodeURIComponent(conversationId)}/fresh`, { method: "POST" }),
  };
}
