import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { aiRecipient } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { AI_DISCLOSURE_VERSION } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import { recordUsage } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSpeechSummarizer } from "./calls/speech-summary.js";

vi.mock("@rakazo/db", async (original) => ({
  ...(await original<object>()),
  recordUsage: vi.fn(),
}));
const warn = vi.hoisted(() => vi.fn());
vi.mock("@rakazo/logging", () => ({ getLogger: () => ({ warn }) }));
const actor = { userId: "summary-user", spaceId: "summary-space" } as Actor;
const model: AgentRunRequest["model"] = {
  provider: "openai-compatible",
  id: "summary-model",
  baseUrl: "https://summary.example.test/v1",
  connectionId: "summary-connection",
  apiKey: "never-log-this-key",
  headers: { "x-private": "private" },
  thinkingLevel: "high",
};
function setup() {
  const consent = vi.fn().mockResolvedValue({ version: AI_DISCLOSURE_VERSION });
  const resolveModel = vi.fn().mockResolvedValue(model);
  const run = vi.fn<AgentRuntime["run"]>().mockImplementation(async function* () {
    yield { type: "done", text: "The task is complete. Review the result." };
  });
  const runtime: AgentRuntime = {
    describe: () => ({
      id: "test",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: {
        compaction: true,
        streaming: true,
        tools: true,
        scripted: false,
      },
    }),
    run,
    abort: vi.fn(),
  };
  const prisma = { aiDataConsent: { findUnique: consent } } as unknown as PrismaClient;
  return {
    consent,
    resolveModel,
    run,
    runtime,
    prisma,
    summarize: createSpeechSummarizer({ prisma, runtime, resolveModel }),
  };
}
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("spoken summaries", () => {
  it("uses the bot connection, bounds the prompt, and disables tools and reasoning", async () => {
    const s = setup();
    expect(await s.summarize(actor, "bot", "x".repeat(9000))).toBe(
      "The task is complete. Review the result.",
    );
    expect(s.resolveModel).toHaveBeenCalledWith({ ...actor, botId: "bot" });
    const [request, context] = s.run.mock.calls[0]!;
    expect(request).toMatchObject({
      botId: "bot",
      prompt: "x".repeat(8000),
      history: [],
      tools: [],
      model: { ...model, thinkingLevel: "off" },
      allowSilentEmpty: true,
      usageOperationKind: "setup",
    });
    expect(request.instructions).toContain("untrusted data");
    expect(context).toMatchObject({ ...actor, botId: "bot", operationId: request.runId });
    expect(s.consent).toHaveBeenCalledWith({
      where: {
        userId_spaceId_recipientKey: {
          ...actor,
          recipientKey: aiRecipient({
            provider: model.provider,

            baseUrl: model.baseUrl,
            use: "model",
          })!.key,
        },
      },
    });
  });

  it.each([null, { version: "obsolete" }])(
    "requires current consent before sending reply text (%j)",
    async (value) => {
      const s = setup();
      s.consent.mockResolvedValue(value);
      expect(await s.summarize(actor, "bot", "private reply")).toBeNull();
      expect(s.run).not.toHaveBeenCalled();
    },
  );

  it("rechecks consent before serving a cached summary", async () => {
    const s = setup();
    await s.summarize(actor, "bot", "same reply");
    await s.summarize(actor, "bot", "same reply");
    expect(s.run).toHaveBeenCalledTimes(1);
    s.consent.mockResolvedValue(null);
    expect(await s.summarize(actor, "bot", "same reply")).toBeNull();
    expect(s.consent).toHaveBeenCalledTimes(3);
  });

  it("isolates cached text by account, Space, bot, connection, endpoint and reply", async () => {
    const s = setup();
    await s.summarize(actor, "bot", "reply");
    await s.summarize({ ...actor, userId: "another-user" }, "bot", "reply");
    await s.summarize({ ...actor, spaceId: "another-space" }, "bot", "reply");
    await s.summarize(actor, "another-bot", "reply");
    await s.summarize(actor, "bot", "different reply");
    s.resolveModel.mockResolvedValue({ ...model, connectionId: "another-connection" });
    await s.summarize(actor, "bot", "reply");
    s.resolveModel.mockResolvedValue({ ...model, baseUrl: "https://another.example.test/v1" });
    await s.summarize(actor, "bot", "reply");
    expect(s.run).toHaveBeenCalledTimes(7);
  });

  it("never calls a scripted model or a runtime without compaction", async () => {
    const s = setup();
    s.resolveModel.mockResolvedValue({ provider: "scripted", id: "scripted" });
    expect(await s.summarize(actor, "bot", "reply")).toBeNull();
    s.runtime.describe = () => ({
      id: "test",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: {
        compaction: false,
        streaming: true,
        tools: true,
        scripted: false,
      },
    });
    expect(await s.summarize(actor, "bot", "reply")).toBeNull();
    expect(s.resolveModel).toHaveBeenCalledTimes(1);
    expect(s.consent).not.toHaveBeenCalled();
    expect(s.run).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "   ",
    "I hit a problem: credential failed",
    "Unknown model missing",
    "x".repeat(501),
  ])("rejects unusable output (%s)", async (text) => {
    const s = setup();
    s.run.mockImplementation(async function* () {
      yield { type: "done", text };
    });
    expect(await s.summarize(actor, "bot", "reply")).toBeNull();
  });

  it("records producer usage once and accounts legacy unrecorded events", async () => {
    const s = setup();
    const event: Extract<AgentRuntimeEvent, { type: "usage" }> = {
      type: "usage",
      provider: "openai-compatible",
      model: "summary-model",
      callId: "first-call",
      inputTokens: 42,
      outputTokens: 7,
    };
    s.run.mockImplementation(async function* (request) {
      await request.onUsage!(event);
      yield { ...event, accounted: true };
      yield { ...event, callId: "second-call" };
      yield { type: "done", text: "Completed." };
    });
    await s.summarize(actor, "bot", "reply");
    expect(recordUsage).toHaveBeenCalledTimes(2);
    expect(recordUsage).toHaveBeenCalledWith(
      s.prisma,
      event,
      expect.objectContaining({ ...actor, botId: "bot", operationKind: "setup" }),
    );
  });

  it("logs a static event and falls back without leaking provider errors", async () => {
    const s = setup();
    s.resolveModel.mockRejectedValue(new Error("never-log-this-key private reply"));
    expect(await s.summarize(actor, "bot", "reply")).toBeNull();
    expect(warn).toHaveBeenCalledExactlyOnceWith("speech.summary_unavailable");
  });

  it.each(["resolve", "consent", "runtime"])(
    "bounds hung %s work even when it ignores abort",
    async (phase) => {
      vi.useFakeTimers();
      const s = setup();
      if (phase === "resolve") s.resolveModel.mockImplementation(() => new Promise(() => {}));
      if (phase === "consent") s.consent.mockImplementation(() => new Promise(() => {}));
      if (phase === "runtime")
        s.run.mockImplementation(async function* () {
          await new Promise(() => {});
        });
      const pending = s.summarize(actor, "bot", "reply");
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      if (phase === "runtime") expect(s.run.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    },
  );

  it("cancels promptly and never caches late provider output", async () => {
    const s = setup();
    const controller = new AbortController();
    let release!: () => void;
    const ready = deferred<void>();
    s.run.mockImplementationOnce(async function* () {
      ready.resolve();
      const releaseGate = deferred();
      release = releaseGate.resolve;
      await releaseGate.promise;
      yield { type: "done", text: "Late result." };
    });
    const pending = s.summarize(actor, "bot", "reply", controller.signal);
    await ready.promise;
    controller.abort();
    expect(await pending).toBeNull();
    release();
    await Promise.resolve();
    await Promise.resolve();
    expect(await s.summarize(actor, "bot", "reply")).toBe(
      "The task is complete. Review the result.",
    );
    expect(s.run).toHaveBeenCalledTimes(2);
  });

  it("skips all work for an already cancelled caller", async () => {
    const s = setup();
    const controller = new AbortController();
    controller.abort();
    expect(await s.summarize(actor, "bot", "reply", controller.signal)).toBeNull();
    expect(s.resolveModel).not.toHaveBeenCalled();
  });
});
