import {
  createLocalAgentHttpClient,
  LOCAL_AGENT_API_PATH,
  LocalAgentHttpError,
} from "@rakazo/chat-ui/local-agent-http";
import { newClientId } from "./platform/client-id";
import { rpc, withSpaceHeaders } from "./query/rpc";

export const localAgentClient = createLocalAgentHttpClient({
  identity: () => rpc.me(),
  newRunId: newClientId,
  runIds: async ({ botId, conversationId }) => {
    const snapshot = await rpc.threads.get({ botId });
    if (snapshot.threadId !== conversationId) throw new Error("Conversation changed");
    return [
      ...(snapshot.activeRuns ?? []).map((run) => run.id),
      ...(snapshot.run ? [snapshot.run.id] : []),
    ];
  },
  request: async (path, input) => {
    const response = await fetch(`${LOCAL_AGENT_API_PATH}${path}`, {
      method: input?.method ?? "GET",
      credentials: "include",
      cache: "no-store",
      headers: withSpaceHeaders({ "content-type": "application/json" }),
      body: input?.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new LocalAgentHttpError(response.status, "request_failed");
    return response.json();
  },
});
