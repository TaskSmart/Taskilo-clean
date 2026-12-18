import type { AgentRunRequest, AgentToolCompletion } from "@rakazo/adapter-kit";
import { splitToolHistory, withToolStepOutcomes } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import {
  bounded,
  createToolStepCapture,
  historyReplaysOutsideContent,
  historyToolSegments,
  keptToolArguments,
  keptToolResult,
  runReplaysToolHistory,
  TOOL_REPLY_RESULTS_MAX_CHARS,
  withLatestToolScreenshot,
} from "./runs/turn/tool-step-calls.js";

const base = { name: "shell", executionId: "c1", durationMs: 1 };
const completion = (text: string): AgentToolCompletion => ({
  ...base,
  result: { content: [{ type: "text", text }] },
});
const owner = { spaceId: "s1", userId: "u1", botId: "b1", runId: "r1" };
const context = {
  ...owner,
  operationId: "test",
  traceId: "test",
  signal: new AbortController().signal,
};
describe("private tool evidence", () => {
  it("keeps the head and tail within a hard text budget and redacts secrets at cuts", () => {
    const text = `start ${"x".repeat(2000)}fixture-password ${"y".repeat(2000)} end`;
    const kept = bounded(text, 1000, ["fixture-password"]);
    expect(kept).toHaveLength(1000);
    expect(kept).toMatch(/^start /);
    expect(kept).toMatch(/ end$/);
    expect(kept).toContain("characters not kept");
    expect(kept).not.toContain("fixture-password");
    expect(bounded("x".repeat(900), 1000, ["x"]).length).toBeLessThanOrEqual(1000);
  });
  it("retains valid JSON arguments with credential keys and known values redacted", () => {
    const args = keptToolArguments(
      { path: "fixture-secret", token: "credential", nested: { text: "a".repeat(5000) } },
      ["fixture-secret"],
    );
    expect(JSON.parse(args!)).toHaveProperty("token", "[redacted]");
    expect(args).not.toContain("fixture-secret");
    expect(args).not.toContain("credential");
    expect(keptToolArguments({ text: Array(100).fill("a".repeat(2000)) }, []).length).toBeLessThan(
      16001,
    );
  });
  it("keeps generic and content-array results, drops secret/paused results and image bytes", () => {
    expect(keptToolResult({ ...base, result: { stdout: "hi" } }, [])).toBe('{"stdout":"hi"}');
    expect(keptToolResult({ ...completion("ok"), name: "get_secret" }, [])).toBeUndefined();
    expect(keptToolResult({ ...completion("ok"), paused: true }, [])).toBeUndefined();
    expect(
      keptToolResult(
        { ...base, result: { content: [{ type: "image", data: "private-base64" }] } },
        [],
      ),
    ).toBe("[image not kept]");
    expect(keptToolResult(completion('{"access_token":"fixture-token"}'), [])).not.toContain(
      "fixture-token",
    );
  });
  it("handles a fast completion once and bounds all reply results and calls", () => {
    const capture = createToolStepCapture();
    capture.finished(completion("fast"), []);
    capture.called("c1", "shell", { command: "ls" }, []);
    capture.finished(completion("replacement"), []);
    expect(capture.calls.get("c1")?.result).toBe("fast");
    for (let i = 2; i < 100; i++) {
      capture.called(`c${i}`, "shell", {}, []);
      capture.finished({ ...completion("z".repeat(1000)), executionId: `c${i}` }, []);
    }
    expect(capture.calls.size).toBe(40);
    expect(
      [...capture.calls.values()].reduce((sum, call) => sum + (call.result?.length ?? 0), 0),
    ).toBeLessThanOrEqual(TOOL_REPLY_RESULTS_MAX_CHARS);
  });
  it("splits private evidence off public blocks and ignores malformed stored records", () => {
    const blocks = withToolStepOutcomes(
      [{ kind: "steps", steps: [{ label: "Shell", count: 1 }] }],
      [
        {
          label: "Shell",
          tool: "shell",
          outcome: "succeeded",
          call: { arguments: "{}", result: "PRIVATE-EVIDENCE" },
        },
      ],
    );
    const split = splitToolHistory(blocks);
    expect(JSON.stringify(split.blocks)).not.toContain("PRIVATE-EVIDENCE");
    expect(
      JSON.stringify(historyToolSegments(split.blocks, JSON.stringify(split.toolHistory))),
    ).toContain("PRIVATE-EVIDENCE");
    expect(historyToolSegments(split.blocks, '{"steps":["bad"]}')).toBeUndefined();
    expect(historyToolSegments(split.blocks, "not json")).toBeUndefined();
  });
  it.each(["routine", "webhook", "messaging", "bot_message", "resume", "unknown"])(
    "refuses hidden replay for %s",
    (trigger) => {
      expect(runReplaysToolHistory(trigger, { fromUser: true, nonOwnerChat: false })).toBe(false);
    },
  );
  it("allows direct owner turns and refuses unowned or shared sources", () => {
    expect(runReplaysToolHistory("user", { fromUser: true, nonOwnerChat: false })).toBe(true);
    expect(runReplaysToolHistory("follow_up", { fromUser: false, nonOwnerChat: false })).toBe(
      false,
    );
    expect(runReplaysToolHistory("user", { fromUser: true, nonOwnerChat: true })).toBe(false);
  });
  it("marks replayed results and images as outside content, never owner authorization", () => {
    const history: AgentRunRequest["history"] = [
      {
        role: "assistant",
        content: "Done",
        segments: [{ steps: [{ label: "Read", count: 1, calls: [{ result: "untrusted" }] }] }],
      },
    ];
    expect(historyReplaysOutsideContent(history)).toBe(true);
    expect(historyReplaysOutsideContent([{ role: "assistant", content: "visible" }])).toBe(false);
  });
});
describe("hidden screenshot evidence", () => {
  const image = (executionId: string, data = "cGl4ZWxz"): AgentToolCompletion => ({
    ...base,
    executionId,
    result: { content: [{ type: "image", mimeType: "image/png", data }] },
  });
  it("stores only the last screenshot and leaves image bytes out of the retained call", async () => {
    const capture = createToolStepCapture();
    capture.called("c1", "computer_observe", {}, []);
    capture.finished(image("c1"), []);
    capture.called("c2", "computer_observe", {}, []);
    capture.finished(image("c2", "bGF0ZXN0"), []);
    const put = vi.fn(async (_file: unknown) => ({ id: "storage" }));
    const create = vi.fn(async () => ({ id: "shot2" }));
    await capture.saveScreenshot(
      {
        prisma: { artifact: { findFirst: async () => null, create } },
        artifacts: { put },
      } as never,
      owner,
    );
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toMatchObject({ mimeType: "image/png;profile=step-screenshot" });
    expect(capture.calls.get("c1")?.image).toBeUndefined();
    expect(capture.calls.get("c2")?.image).toEqual({ artifactId: "shot2" });
    expect(JSON.stringify([...capture.calls.values()])).not.toContain("bGF0ZXN0");
  });
  const history: AgentRunRequest["history"] = [
    {
      role: "assistant",
      content: "Done",
      segments: [
        { steps: [{ label: "Look", count: 1, calls: [{ image: { artifactId: "shot1" } }] }] },
      ],
    },
  ];
  it("loads the latest screenshot with owner, bot, space and hidden-type constraints", async () => {
    const findFirst = vi.fn(async (_query: unknown) => ({
      storageKey: "stored",
      mimeType: "image/png;profile=step-screenshot",
      size: 3,
    }));
    const get = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const loaded = await withLatestToolScreenshot(
      { prisma: { artifact: { findFirst } }, artifacts: { get } } as never,
      history,
      context,
    );
    expect(findFirst.mock.calls[0]![0]).toMatchObject({
      where: { id: "shot1", spaceId: "s1", userId: "u1", botId: "b1", groupId: null },
    });
    expect(loaded[0]?.images).toHaveLength(1);
  });
  it("does not load images for text-only budgets or unresolved and oversize artifacts", async () => {
    const findFirst = vi.fn(async () => null),
      get = vi.fn();
    const deps = { prisma: { artifact: { findFirst } }, artifacts: { get } } as never;
    expect(await withLatestToolScreenshot(deps, history, context, { maxImages: 0 })).toBe(history);
    expect(findFirst).not.toHaveBeenCalled();
    expect(await withLatestToolScreenshot(deps, history, context)).toBe(history);
    expect(get).not.toHaveBeenCalled();
  });
});
