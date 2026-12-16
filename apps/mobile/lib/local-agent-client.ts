import {
  createLocalAgentHttpClient,
  LOCAL_AGENT_API_PATH,
  LocalAgentHttpError,
} from "@rakazo/chat-ui/local-agent-http";
import type { MobileMe } from "./api/api";
import { captureApiRequestContext, fetchMobileJson, rpc } from "./api/api";
import type { MobileSnapshot } from "./api/mobile-types";

export const localAgentClient = createLocalAgentHttpClient({
  identity: () => rpc<MobileMe>("me"),
  newRunId: () =>
    globalThis.crypto?.randomUUID?.() ??
    `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  runIds: async ({ botId, conversationId }) => {
    const snapshot = await rpc<MobileSnapshot>("threads/get", { botId });
    if (snapshot.threadId !== conversationId) throw new Error("Conversation changed");
    return [
      ...(snapshot.activeRuns ?? []).map((run) => run.id),
      ...(snapshot.run ? [snapshot.run.id] : []),
    ];
  },
  request: async (path, input) => {
    const context = await captureApiRequestContext();
    const { response, body } = await fetchMobileJson<unknown>(
      `${context.apiBase}${LOCAL_AGENT_API_PATH}${path}`,
      {
        method: input?.method ?? "GET",
        headers: { ...context.headers, "content-type": "application/json", origin: "rakazo://" },
        body: input?.body === undefined ? undefined : JSON.stringify(input.body),
      },
    );
    if (!response.ok) throw new LocalAgentHttpError(response.status, "request_failed");
    return body;
  },
});
