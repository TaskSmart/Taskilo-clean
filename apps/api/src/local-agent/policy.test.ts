import type { LocalAgentEvent, LocalAgentRuntimeRecord } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  credential,
  digest,
  nextState,
  online,
  publicRun,
  requireRecent,
  runtimePermitsDispatch,
} from "./policy.js";

const now = new Date("2026-10-19T12:00:00Z");
const event = (type: string) => ({ type }) as LocalAgentEvent;

describe("local-agent server policy", () => {
  it("issues independent 256-bit credentials and stores only a hash", () => {
    const first = credential();
    const second = credential();
    expect(first.token).toMatch(/^[\w-]{43}$/);
    expect(first.token).not.toBe(second.token);
    expect(first.credentialHash).toBe(digest(first.token));
    expect(first.credentialHash).not.toContain(first.token);
  });

  it("expires presence after 45 seconds and revocation overrides recent heartbeats", () => {
    const device = { lastSeenAt: now, revokedAt: null };
    expect(online(device, new Date(now.getTime() + 44_999))).toBe(true);
    expect(online(device, new Date(now.getTime() + 45_000))).toBe(false);
    expect(online({ ...device, revokedAt: now }, now)).toBe(false);
    expect(online({ ...device, lastSeenAt: null }, now)).toBe(false);
  });

  it("rejects stale and future frames", () => {
    expect(() => requireRecent(new Date(now.getTime() - 300_001).toISOString(), now)).toThrow(
      "stale_message",
    );
    expect(() => requireRecent(new Date(now.getTime() + 60_001).toISOString(), now)).toThrow(
      "stale_message",
    );
  });

  it("validates start, approval, and terminal transitions", () => {
    expect(nextState("starting", event("run.started"))).toBe("running");
    expect(nextState("running", event("approval.requested"))).toBe("awaiting_approval");
    expect(nextState("awaiting_approval", event("approval.resolved"))).toBe("running");
    expect(nextState("running", event("run.completed"))).toBe("completed");
    for (const state of ["queued", "awaiting_host", "starting", "awaiting_approval"]) {
      expect(() => nextState(state, event("run.completed"))).toThrow("invalid_transition");
    }
    for (const state of ["completed", "failed", "cancelled", "interrupted"]) {
      expect(() => nextState(state, event("run.started"))).toThrow("run_settled");
    }
    expect(() => nextState("running", event("run.started"))).toThrow("invalid_transition");
    expect(() => nextState("awaiting_approval", event("assistant.delta"))).toThrow(
      "invalid_transition",
    );
  });

  it("allows restricted read-only runtimes and requires approvals before enabling changes", () => {
    const runtime = {
      runtimeId: "codex",
      availability: "ready",
      authentication: "authenticated",
      version: "1.0.0",
      checkedAt: now.toISOString(),
      capabilities: {
        resume: true,
        cancellation: true,
        approvals: false,
        modelDiscovery: false,
        plans: true,
        fileChanges: false,
        usage: true,
      },
    } satisfies LocalAgentRuntimeRecord;
    expect(runtimePermitsDispatch(runtime)).toBe(true);
    expect(
      runtimePermitsDispatch({
        ...runtime,
        capabilities: { ...runtime.capabilities, fileChanges: true },
      }),
    ).toBe(false);
    expect(
      runtimePermitsDispatch({
        ...runtime,
        capabilities: { ...runtime.capabilities, fileChanges: true, approvals: true },
      }),
    ).toBe(true);
    expect(
      runtimePermitsDispatch({
        ...runtime,
        capabilities: { ...runtime.capabilities, cancellation: false },
      }),
    ).toBe(false);
  });

  it("exposes no native identifiers or internal credentials in run responses", () => {
    const row = {
      runId: "run",
      state: "running",
      lastEventSequence: 3,
      deviceId: "host",
      runtimeId: "codex",
      folderGrantId: "grant",
      errorCode: null,
      nativeSessionId: "private",
      credentialHash: "private",
    };
    expect(JSON.stringify(publicRun(row))).not.toContain("private");
  });
});
