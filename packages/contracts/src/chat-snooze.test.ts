import { describe, expect, it } from "vitest";
import { appContract } from "./rpc/app-contract.js";

describe("chat snooze contract", () => {
  const schema = appContract.threads.snooze["~orpc"].inputSchema!;
  it.each([
    { botId: "bot", until: null },
    { groupId: "group", until: "2026-11-15T13:00:00Z" },
    { botId: "bot", until: "2026-11-15T16:00:00+03:00" },
  ])("accepts a chat target with a wake time or unsnooze", (input) => {
    expect(schema.safeParse(input).success).toBe(true);
  });
  it.each([
    { until: null },
    { botId: "bot", groupId: "group", until: null },
    { botId: "bot", until: "invalid" },
    { botId: "bot", until: "2026-11-15" },
    { botId: "bot", until: "2026-11-15T13:00:00" },
  ])("rejects ambiguous targets and invalid or timezone-free dates", (input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
});
