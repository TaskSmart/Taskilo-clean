import type { AgentToolCompletion } from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import {
  toolCompletionAuditPayload,
  toolCompletionFromResult,
  toolCompletionOutcome,
} from "./runs/turn/tool-completion-audit.js";

const base = { name: "shell", executionId: "call-1", durationMs: 5 };
describe("tool completion outcome", () => {
  it.each([
    [{ result: { content: [] } }, "succeeded"],
    [{ error: new Error("failure") }, "failed"],
    [{ result: { error: "reported failure" } }, "failed"],
    [{ result: { content: [], details: { isError: true } } }, "failed"],
    [{ result: { isError: true } }, "failed"],
    [{ result: { content: [], details: { error: { message: "reported failure" } } } }, "failed"],
    [{ result: { code: 0 } }, "succeeded"],
    [{ result: { code: 1 } }, "failed"],
    [{ result: { exitCode: 127 } }, "failed"],
    [{ result: { details: { exitCode: 2 } } }, "failed"],
    [{ result: { details: { code: 0 } } }, "succeeded"],
    [{ paused: true, result: { code: 1 } }, undefined],
    [{ error: new Error("authoritative"), result: { code: 0 } }, "failed"],
  ] satisfies Array<[Partial<AgentToolCompletion>, string | undefined]>)(
    "classifies %j",
    (completion, expected) => {
      expect(toolCompletionOutcome({ ...base, ...completion })).toBe(expected);
    },
  );
  it("classifies the scripted-result path without changing its payload", () => {
    const result = { code: 9, stdout: "private output", stderr: "" };
    const completion = toolCompletionFromResult(base, result);
    expect(toolCompletionOutcome(completion)).toBe("failed");
    expect(completion.result).toBe(result);
    expect(completion).not.toHaveProperty("error");
  });
});

it("records a nonzero command exit as a failed audit outcome without retaining its output", () => {
  const payload = toolCompletionAuditPayload({
    ...base,
    result: { code: 9, stdout: "private stdout" },
  });
  expect(payload.outcome).toBe("error");
  expect(JSON.stringify(payload)).not.toContain("private stdout");
});
