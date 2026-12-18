import type { JsonObject } from "@earendil-works/pi-ai";
import type { AgentRunRequest, AgentRuntimeEvent, ConnectorTool } from "@rakazo/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnCheckpoint } from "./runs/turn/turn-checkpoint.js";
import { serializeTurnCheckpoint, turnCheckpointSelection } from "./runs/turn/turn-checkpoint.js";
import { PiAgentRuntime } from "./runtime/pi/pi-runtime.js";
import { builtinAgentTools } from "./tools/builtin.tool-definition.js";

const model = {
  provider: "openai-compatible",
  id: "fixture",
  connectionId: "fixture-connection",
  baseUrl: "http://127.0.0.1:9/v1",
  allowPrivateEndpoint: true,
  contextWindow: 128_000,
  maxTokens: 1024,
} as const;
const context = {
  operationId: "checkpoint",
  traceId: "checkpoint",
  userId: "user",
  spaceId: "space",
  signal: AbortSignal.timeout(10_000),
};
const write: ConnectorTool = {
  name: "write_file",
  description: "Write a file",
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" }, content: { type: "string" } },
    required: ["path", "content"],
  },
};
const call = (
  id: string,
  name = "write_file",
  args = { path: "notes/result.txt", content: id } as JsonObject,
) => ({ type: "toolCall" as const, id, name, arguments: args });
const saved = (
  calls = [call("pending"), call("sibling")],
  executionMode: "parallel" | "sequential" = "parallel",
): TurnCheckpoint => ({
  version: 1,
  provider: model.provider,
  model: model.id,
  systemPrompt: "Saved instructions",
  pendingToolCallId: "pending",
  executionMode,
  selection: {
    provider: model.provider,
    id: model.id,
    connectionId: model.connectionId,
    auth: "api-key",
  },
  historyMessageIds: ["original"],
  messages: [
    { role: "user", content: "Original task", timestamp: 0 },
    {
      role: "assistant",
      content: calls,
      api: "openai-completions",
      provider: model.provider,
      model: model.id,
      stopReason: "toolUse",
      timestamp: 0,
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  ],
});
const reply = (
  toolCalls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>,
) =>
  new Response(
    `data: ${JSON.stringify({ id: "fixture", choices: [{ index: 0, delta: toolCalls ? { role: "assistant", tool_calls: toolCalls.map((c, index) => ({ index, id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) } : { role: "assistant", content: "Done." }, finish_reason: toolCalls ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "content-type": "text/event-stream" } },
  );
async function run(overrides: Partial<AgentRunRequest>) {
  const events: AgentRuntimeEvent[] = [];
  for await (const event of new PiAgentRuntime({
    modelFetch: (input, init) => globalThis.fetch(input, init),
  }).run(
    {
      botId: "bot",
      threadId: "thread",
      runId: `checkpoint-${Math.random()}`,
      instructions: "New instructions",
      prompt: "Resume",
      history: [],
      tools: [write],
      model,
      ...overrides,
    },
    { ...context, signal: AbortSignal.timeout(10_000) },
  ))
    events.push(event);
  return events;
}
afterEach(() => vi.restoreAllMocks());
describe("Pi durable turn resume", () => {
  it("replays only the pending parallel call and labels unknown siblings uncertain", async () => {
    const bodies: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return reply();
    });
    const executeTool = vi.fn<NonNullable<AgentRunRequest["executeTool"]>>(async () => ({
      ok: true,
    }));
    const checkpoint = serializeTurnCheckpoint(saved());
    await run({
      turnCheckpoint: checkpoint,
      executeTool,
    });
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool.mock.calls[0]?.[2]).toBe(JSON.stringify(["pi-tool", "main", "pending"]));
    expect(JSON.stringify(bodies).match(/Saved instructions/g)).toHaveLength(1);
    expect(JSON.stringify(bodies)).toContain("Saved instructions");
    expect(JSON.stringify(bodies)).not.toContain("New instructions");
    expect(JSON.stringify(bodies)).toContain("uncertain");
    expect(bodies).toHaveLength(1);
  });
  it("continues a known unstarted sequential tail in transcript order", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());
    const ids: string[] = [];
    await run({
      turnCheckpoint: serializeTurnCheckpoint(saved(undefined, "sequential")),
      executeTool: async (_n, _a, id) => {
        ids.push(id);
        return { ok: true };
      },
    });
    expect(ids).toEqual(
      ["pending", "sibling"].map((id) => JSON.stringify(["pi-tool", "main", id])),
    );
  });
  it("captures an interactive pause and resumes its untouched tail without asking again", async () => {
    const ask = builtinAgentTools.find((tool) => tool.name === "ask_user")!;
    const tail = builtinAgentTools.find((tool) => tool.name === "remember")!;
    let requests = 0;
    const captures = new Map<string, () => string>();
    let checkpoint = "";
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      ++requests === 1
        ? reply([
            {
              id: "pending",
              name: "ask_user",
              arguments: { question: "Which format?", options: ["CSV", "JSON"] },
            },
            {
              id: "tail",
              name: "remember",
              arguments: { operations: [{ action: "add", content: "Fixture fact" }] },
            },
          ])
        : reply(),
    );
    const executeTool = vi.fn(async () => ({ ok: true }));
    for await (const event of new PiAgentRuntime({
      modelFetch: (input, init) => globalThis.fetch(input, init),
    }).run(
      {
        botId: "bot",
        threadId: "thread",
        runId: "capture-fixture",
        instructions: "Stable",
        prompt: "Original task",
        history: [],
        tools: [ask, tail],
        model,
        executeTool,
        onCheckpoint: async (capture, id) => {
          captures.set(id, capture);
        },
      },
      { ...context, signal: AbortSignal.timeout(10_000) },
    )) {
      if (event.type === "ask") checkpoint = captures.get(event.executionId!)!();
    }
    expect(checkpoint).toContain("pendingToolCallId");
    expect(executeTool).not.toHaveBeenCalled();
    expect(turnCheckpointSelection(checkpoint).connectionId).toBe(model.connectionId);
    const resumed = await run({
      tools: [ask, tail],
      turnCheckpoint: checkpoint,
      prompt: "CSV",
      executeTool,
    });
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(resumed.some((e) => e.type === "ask")).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([
    { ...model, connectionId: "different-connection" },
    { ...model, id: "different-model" },
    {
      ...model,
      oauth: { credential: { type: "oauth", accessToken: "fixture", refreshToken: "fixture" } },
    },
  ])("refuses a changed pinned identity before a provider or tool call", async (changed) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());
    const executeTool = vi.fn();
    await expect(
      run({
        model: changed as AgentRunRequest["model"],
        turnCheckpoint: serializeTurnCheckpoint(saved()),
        executeTool,
      }),
    ).rejects.toThrow("Pinned turn model");
    expect(fetch).not.toHaveBeenCalled();
    expect(executeTool).not.toHaveBeenCalled();
  });
  it("retains a completed sibling without executing it again", async () => {
    const snapshot = saved();
    snapshot.messages.push({
      role: "toolResult",
      toolCallId: "sibling",
      toolName: "write_file",
      content: [{ type: "text", text: "Already completed" }],
      isError: false,
      timestamp: 0,
    });
    const bodies: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return reply();
    });
    const executeTool = vi.fn(async () => ({ ok: true }));
    await run({ turnCheckpoint: serializeTurnCheckpoint(snapshot), executeTool });
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(bodies)).toContain("Already completed");
    expect(JSON.stringify(bodies)).not.toContain("uncertain");
  });
  it("does not open a provider when the pending tool is unavailable", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => reply());
    await expect(
      run({ turnCheckpoint: serializeTurnCheckpoint(saved()), tools: [] }),
    ).rejects.toThrow("no longer available");
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { version: 2 },
    { ...saved(), selection: { ...saved().selection, auth: "changed" } },
  ])("rejects invalid saved identities (%j)", (value) => {
    expect(() => turnCheckpointSelection(JSON.stringify(value))).toThrow();
  });
});
