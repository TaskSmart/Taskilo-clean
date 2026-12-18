import { describe, expect, it } from "vitest";
import { UserComputerAppSchema, userComputerOwner } from "./user-computer-tools.js";

const owned = {
  trigger: "user",
  sourceRole: "user",
  sourceThreadId: "thread",
  runThreadId: "thread",
  messagingChannelRun: false,
  runUserId: "owner",
  botUserId: "owner",
};
describe("paired-computer run owner", () => {
  it.each(["user", "follow_up"])("admits an owner's direct %s", (trigger) => {
    expect(userComputerOwner({ ...owned, trigger })).toBe("owner");
  });
  it.each([
    "routine",
    "webhook",
    "messaging",
    "bot",
    "created",
    "call_end",
    "helper",
    "initiative",
  ])("refuses %s", (trigger) => {
    expect(userComputerOwner({ ...owned, trigger })).toBeUndefined();
  });
  it.each([
    { sourceRole: "bot" },
    { sourceRole: undefined },
    { sourceThreadId: "another" },
    { sourceThreadId: undefined },
    { botUserId: "another" },
    { messagingChannelRun: true },
    { sharedThread: true },
  ])("refuses another speaker or shared surface: %o", (change) => {
    expect(userComputerOwner({ ...owned, ...change })).toBeUndefined();
  });
  it.each([
    "Safari",
    "com.apple.Safari\n",
    "com.apple.Safari;open",
    "com.apple.\u202eSafari",
    {},
    `a.${"a".repeat(60)}`,
  ])("rejects ambiguous application identity %o", (app) => {
    expect(UserComputerAppSchema.safeParse(app).success).toBe(false);
  });
  it("uses the exact application identity shown by the approval", () => {
    expect(UserComputerAppSchema.parse("com.apple.Safari")).toBe("com.apple.Safari");
  });
});
