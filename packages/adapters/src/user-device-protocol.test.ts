import { describe, expect, it } from "vitest";
import {
  userComputerDeadlineMs,
  userComputerRequest,
  userDeviceClientMessage,
  userDeviceServerMessage,
} from "./computers/host/user-device-protocol.js";

const scope = { spaceId: "space", botId: "bot", runId: "run" };
describe("paired computer wire protocol", () => {
  it("requires scope and rejects unknown request fields and operations", () => {
    expect(userComputerRequest.parse({ ...scope, method: "environment" })).toEqual({
      ...scope,
      method: "environment",
    });
    for (const request of [
      { botId: "bot", method: "environment" },
      { ...scope, method: "destroy" },
      { ...scope, method: "environment", token: "injected" },
      { ...scope, method: "provision", spaceId: "../space" },
    ])
      expect(userComputerRequest.safeParse(request).success).toBe(false);
  });
  it("bounds command time and arguments and derives an absolute deadline", () => {
    const command = userComputerRequest.parse({
      ...scope,
      method: "execute",
      command: { argv: ["echo", "fixture"], timeoutMs: 1000 },
    });
    expect(userComputerDeadlineMs(command)).toBe(31_000);
    for (const value of [
      { argv: [] },
      { argv: ["x"], timeoutMs: 3600_001 },
      { argv: ["x"], env: { TOKEN: "injected" } },
      { argv: Array(1025).fill("x") },
    ])
      expect(
        userComputerRequest.safeParse({ ...scope, method: "execute", command: value }).success,
      ).toBe(false);
  });
  it("restricts screen batches to the named app without paths or app switching", () => {
    const request = {
      ...scope,
      method: "screenAct",
      app: "Notes",
      actions: [{ kind: "key", key: "Enter" }],
    };
    expect(userComputerRequest.safeParse(request).success).toBe(true);
    for (const change of [
      { app: "" },
      { app: "  " },
      { app: "/Applications/Notes.app" },
      { actions: [] },
      { actions: [{ kind: "focus", application: "Other" }] },
      { actions: [{ kind: "open", path: "secret" }] },
      { actions: Array(25).fill({ kind: "wait", ms: 1 }) },
      { actions: [{ kind: "wait", ms: 10_001 }] },
      { actions: [{ kind: "pointer", type: "click", x: -1, y: 0 }] },
    ])
      expect(userComputerRequest.safeParse({ ...request, ...change }).success).toBe(false);
  });
  it("requires an explicit frame kind and rejects ambiguous terminal frames", () => {
    const frame = (value: unknown) =>
      userDeviceClientMessage.safeParse({ type: "frame", id: "request", frame: value }).success;
    expect(frame({ value: null })).toBe(true);
    expect(frame({ done: true })).toBe(true);
    expect(frame({ heartbeat: true })).toBe(true);
    for (const value of [
      {},
      { done: false },
      { error: "" },
      { value: "x", done: true },
      { error: "x".repeat(513) },
    ])
      expect(frame(value)).toBe(false);
    expect(
      userDeviceServerMessage.safeParse({
        type: "request",
        id: "request",
        request: { botId: "bot", method: "environment" },
      }).success,
    ).toBe(true);
    expect(
      userDeviceServerMessage.safeParse({
        type: "request",
        id: "request",
        userId: "user",
        request: { botId: "bot", method: "environment" },
      }).success,
    ).toBe(false);
  });
});
