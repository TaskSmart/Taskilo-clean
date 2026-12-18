import { expect, it } from "vitest";
import type { LocalAgentRunView } from "./local-agent";
import { approvalOpen, runActive, runtimeReady } from "./local-agent";

const run: LocalAgentRunView = {
  id: "run-1",
  hostId: "host-1",
  runtimeId: "codex",
  folderGrantId: "folder-1",
  state: "awaiting_approval",
  cancellationRequested: false,
  output: "",
  approvals: [],
};
const approval = {
  id: "approval-1",
  summary: "Write file",
  expiresAt: "2026-10-19T12:00:00Z",
  decision: null,
};
it("closes approval exactly at expiry, on settlement, and while stopping", () => {
  const expiry = Date.parse(approval.expiresAt);
  expect(approvalOpen(run, approval, expiry - 1)).toBe(true);
  expect(approvalOpen(run, approval, expiry)).toBe(false);
  expect(approvalOpen({ ...run, state: "cancelled" }, approval, expiry - 1)).toBe(false);
  expect(approvalOpen({ ...run, cancellationRequested: true }, approval, expiry - 1)).toBe(false);
  expect(approvalOpen(run, { ...approval, decision: "deny" }, expiry - 1)).toBe(false);
});
it("keeps interrupted and cancelled runs terminal and absent runtimes unavailable", () => {
  expect(runActive(run)).toBe(true);
  expect(runActive({ ...run, state: "interrupted" })).toBe(false);
  expect(runActive({ ...run, state: "cancelled" })).toBe(false);
  expect(runtimeReady()).toBe(false);
});
