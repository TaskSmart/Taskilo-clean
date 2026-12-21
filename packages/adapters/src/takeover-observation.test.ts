import { describe, expect, it } from "vitest";
import { TakeoverObservationGate } from "./takeover-observation.js";

describe("takeover observation gate", () => {
  it("blocks shell, files and input until a fresh successful observation", () => {
    const gate = new TakeoverObservationGate(true);
    for (const name of ["shell", "read_file", "computer_act", "browser_act"])
      expect(gate.refusal(name)).toMatch(/fresh/);
    expect(gate.refusal("browser_snapshot")).toBeNull();
    gate.completed("browser_snapshot", { url: "https://example.test", fallback: "computer_act" });
    expect(gate.refusal("shell")).not.toBeNull();
    gate.completed("browser_snapshot", { url: "https://example.test", tree: "Signed out" });
    expect(gate.refusal("shell")).toBeNull();
    gate.requireObservation();
    expect(gate.refusal("browser_act")).not.toBeNull();
  });
  it("accepts image envelopes but rejects failed or empty observations", () => {
    const gate = new TakeoverObservationGate(true);
    gate.completed("computer_observe", {
      kind: "agent_tool_result",
      content: [{ type: "text", text: "failed" }],
    });
    expect(gate.refusal("computer_act")).not.toBeNull();
    gate.completed("computer_observe", {
      kind: "agent_tool_result",
      content: [{ type: "image", data: "image" }],
      details: { error: "locked" },
    });
    expect(gate.refusal("computer_act")).not.toBeNull();
    gate.completed("computer_observe", {
      kind: "agent_tool_result",
      content: [{ type: "image", data: "image" }],
    });
    expect(gate.refusal("computer_act")).toBeNull();
  });
});
