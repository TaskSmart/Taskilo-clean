import { expect, it, vi } from "vitest";
import { createLocalAgentHttpClient, LocalAgentHttpError } from "./local-agent-http";

const run = {
  runId: "run-1",
  hostId: "host-1",
  runtimeId: "codex",
  folderGrantId: "grant-1",
  state: "running",
  lastEventSequence: 2,
  error: null,
};
function setup() {
  const request = vi.fn(
    async (_path: string, _input?: { method: "POST"; body?: unknown }): Promise<unknown> => run,
  );
  const client = createLocalAgentHttpClient({
    request,
    identity: async () => ({ userId: "user-1", spaceId: "space-1" }),
    runIds: async () => ["run-1"],
    newRunId: () => "run-1",
  });
  return { request, client };
}
it("builds a validated scoped start envelope with the safe approval policy", async () => {
  const { request, client } = setup();
  await client.start({
    botId: "bot-1",
    conversationId: "thread-1",
    hostId: "host-1",
    runtimeId: "codex",
    folderGrantId: "grant-1",
    prompt: "Inspect the project",
  });
  expect(request).toHaveBeenCalledWith("/runs", {
    method: "POST",
    body: expect.objectContaining({
      type: "run.start",
      deviceId: "host-1",
      protocolVersion: 1,
      runId: "run-1",
      payload: {
        scope: {
          accountId: "user-1",
          workspaceId: "space-1",
          botId: "bot-1",
          conversationId: "thread-1",
          hostId: "host-1",
          runtimeId: "codex",
          folderGrantId: "grant-1",
          runId: "run-1",
        },
        prompt: "Inspect the project",
        policy: { sandbox: "workspace-write", network: "deny", approval: "required" },
      },
    }),
  });
});
it("filters grants to the requested bot and never synthesizes a full local path", async () => {
  const { request, client } = setup();
  request.mockResolvedValue({
    grants: [
      { id: "grant-1", botId: "bot-1", displayName: "Project" },
      { id: "other-grant", botId: "bot-2", displayName: "Other" },
    ],
  });
  expect(await client.folders({ hostId: "host-1", botId: "bot-1" })).toEqual([
    { id: "grant-1", hostId: "host-1", displayName: "Project", displayPath: "", revokedAt: null },
  ]);
});
it("retains a stop request until confirmed and sends scoped approval and revoke endpoints", async () => {
  const { request, client } = setup();
  await client.cancel({ runId: "run-1" });
  expect(
    (await client.runs({ botId: "bot-1", conversationId: "thread-1" }))[0]?.cancellationRequested,
  ).toBe(true);
  await client.approve({ runId: "run-1", approvalId: "approval-1", decision: "deny" });
  expect(request).toHaveBeenCalledWith("/runs/run-1/approvals/approval-1", {
    method: "POST",
    body: { decision: "deny" },
  });
  await client.revokeFolder({ hostId: "host-1", folderGrantId: "grant-1" });
  expect(request).toHaveBeenCalledWith("/devices/host-1/grants/grant-1/revoke", { method: "POST" });
});
it("ignores ordinary Taskilo runs but fails closed on authorization and malformed local runs", async () => {
  const { request, client } = setup();
  request.mockRejectedValue(new LocalAgentHttpError(404, "not_found"));
  expect(await client.runs({ botId: "bot-1", conversationId: "thread-1" })).toEqual([]);
  request.mockRejectedValue(new LocalAgentHttpError(403, "forbidden"));
  await expect(client.runs({ botId: "bot-1", conversationId: "thread-1" })).rejects.toBeInstanceOf(
    LocalAgentHttpError,
  );
  request.mockResolvedValue({ ...run, state: "provider_raw_status" });
  await expect(client.runs({ botId: "bot-1", conversationId: "thread-1" })).rejects.toThrow();
});
