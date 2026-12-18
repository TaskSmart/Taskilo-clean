import { z } from "zod";

export const USER_COMPUTER_SHELL_TOOL = "user_computer_shell";
export const USER_COMPUTER_OBSERVE_TOOL = "user_computer_observe";
export const USER_COMPUTER_ACT_TOOL = "user_computer_act";
export const USER_COMPUTER_SCREEN_TOOLS: ReadonlySet<string> = new Set([
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_ACT_TOOL,
]);
export const USER_COMPUTER_TOOLS: ReadonlySet<string> = new Set([
  USER_COMPUTER_SHELL_TOOL,
  ...USER_COMPUTER_SCREEN_TOOLS,
]);

/** An installed application identity, shared by the approval and the native request. */
export const UserComputerAppSchema = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*)+$(?![\s\S])/);

export function userComputerOwner(input: {
  trigger: string;
  sourceRole?: string;
  sourceThreadId?: string;
  runThreadId: string;
  messagingChannelRun: boolean;
  sharedThread?: boolean;
  runUserId: string;
  botUserId: string;
}): string | undefined {
  if (input.trigger !== "user" && input.trigger !== "follow_up") return undefined;
  if (input.sourceRole !== "user" || input.messagingChannelRun || input.sharedThread)
    return undefined;
  if (input.sourceThreadId !== input.runThreadId || input.runUserId !== input.botUserId)
    return undefined;
  return input.runUserId;
}
