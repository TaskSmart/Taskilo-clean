import path from "node:path";
import type { AgentToolExecutionResult, ProcessEvent } from "@rakazo/adapter-kit";
import {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_SHELL_TOOL,
} from "@rakazo/contracts";
import type { ApprovalMode } from "@rakazo/core";
import { redactSecrets } from "@rakazo/core";
import { sandboxCommandTimeoutMs } from "@rakazo/core/node/sandbox-command";
import { z } from "zod";
import type { HostComputerEnvironment } from "../../computers/host/host-computer-protocol.js";
import { nativeShellCommandArgv } from "../../computers/host/native-shell.js";
import { userComputerGate as savedUserComputerConsent } from "../../computers/host/user-computer-consent.js";
import {
  USER_COMPUTER_SCREEN_TOOLS,
  USER_COMPUTER_TOOLS,
  userComputerAppName,
} from "../../computers/host/user-computer-tools.js";
import {
  isRunningShellCommand,
  observeShellCommand,
  SHELL_STILL_RUNNING_NOTICE,
} from "../../computers/sandbox/shell-command-stream.js";

export const shellArgs = z.strictObject({
  computerId: z.string().trim().min(1).optional(),
  command: z.string().min(1).max(3000),
  cwd: z.string().max(512).optional(),
});

const UNCERTAIN = "Your computer did not finish the request. Check the result before retrying.";

import type {
  HostScreenAction,
  HostScreenActResult,
  HostScreenObservation,
} from "../../computers/screens/host-screen.js";

import { HOST_SCREEN_MAX_ACTIONS, hostScreenAction } from "../../computers/screens/host-screen.js";

import type { RunContext } from "../assembly/run-context.js";

import { isRunTaintedBeyondOwnComputer } from "../assembly/run-context.js";

import type { ToolCall } from "./run-tool-gate.js";

export {
  USER_COMPUTER_ACT_TOOL,
  USER_COMPUTER_OBSERVE_TOOL,
  USER_COMPUTER_SCREEN_TOOLS,
  USER_COMPUTER_SHELL_TOOL,
  USER_COMPUTER_TOOLS,
  userComputerAppName,
};

/** Whether the run's owner has their desktop connected, or could connect one. */
export type UserComputerState = "connected" | "offline" | undefined;

const USER_COMPUTER_UNAVAILABLE =
  'The user\'s computer is not connected. If the task needs it, ask them to open the Taskilo desktop app and turn on "Let bots use this computer" in its settings.';

/**
 * Whose own computer this run may reach: the bot owner's, when their own message started it or it
 * is one of their routines they let use it (see routineRunUsesOwnerComputer). Other routines,
 * webhooks, channels, other bots and other people's messages reach no one's.
 */
export function userComputerOwner(input: {
  trigger: string;
  sourceRole: string | undefined;
  messagingChannelRun: boolean;
  runUserId: string;
  botUserId: string;
  ownerComputerRoutine: boolean;
}): string | undefined {
  if (input.messagingChannelRun || input.runUserId !== input.botUserId) return undefined;
  const allowed =
    input.trigger === "routine"
      ? input.ownerComputerRoutine
      : (input.trigger === "user" || input.trigger === "follow_up") && input.sourceRole === "user";
  return allowed ? input.runUserId : undefined;
}

/**
 * Only an explicit Space grant made since pairing permits later calls without asking.
 * A one-time allowance never persists. Screen grants are per app. Once a routine reads
 * outside content, such as a fetched page, every call asks again whatever the mode or earlier
 * approvals. The owner's own computer output does not count, so a routine can take several steps.
 */
export async function userComputerGate(
  ctx: RunContext,
  blocked: boolean,
  name: string,
  args: Record<string, unknown>,
  _mode: ApprovalMode,
): Promise<"deny" | "allow" | "ask"> {
  if (blocked) return "deny";
  if (ctx.run.trigger === "routine" && (await isRunTaintedBeyondOwnComputer(ctx))) return "ask";
  return savedUserComputerConsent({
    prisma: ctx.deps.prisma,
    pairedSince: (await ctx.deps.userDevices?.pairedSince(ctx.run.userId)) ?? null,
    spaceId: ctx.run.spaceId,
    userId: ctx.run.userId,
    blocked,
    name,
    args,
  });
}

export function userComputerCwd(environment: HostComputerEnvironment, cwd: unknown): string {
  const paths = environment.platform === "win32" ? path.win32 : path.posix;
  const requested = typeof cwd === "string" ? cwd.trim() : "";
  if (!requested || requested === "~") return environment.home;
  const expanded = /^~[\\/]/.test(requested)
    ? paths.join(environment.home, requested.slice(2))
    : requested;
  const resolved = paths.resolve(environment.home, expanded);
  const relative = paths.relative(environment.home, resolved);
  if (relative === ".." || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative))
    throw new Error("cwd must be inside the user's home folder; cd elsewhere within the command");
  return resolved;
}

/** Every step uses one captured connection. Transport failures remain an uncertain durable effect. */

async function lastValue<T>(values: AsyncIterable<T>): Promise<T> {
  let result:
    | {
        value: T;
      }
    | undefined;
  for await (const value of values) result = { value };
  if (!result) throw new Error("no response");
  return result.value;
}

/** Checked again at execution: the desktop can disconnect or be revoked after the offer. */
async function connectedUserComputer(ctx: RunContext, computerId?: string) {
  const owner = ctx.source.userComputerOwner;
  const devices = ctx.deps.userDevices;
  const device =
    owner && devices ? await devices.connected(owner, computerId).catch(() => null) : null;
  return owner && devices && device ? { owner, devices, deviceId: device.deviceId } : undefined;
}

const TARGET_UNAVAILABLE =
  "The selected computer is disconnected or not allowed for this user. Use user_computer_list to see available computers.";

function requestedComputer(args: Record<string, unknown>): {
  computerId?: string;
  error?: string;
} {
  if (args.computerId === undefined) return {};
  if (typeof args.computerId !== "string" || !args.computerId.trim() || args.computerId.length > 64)
    return { error: "computerId must be a non-empty computer id from user_computer_list." };
  return { computerId: args.computerId };
}

export async function userComputerList(ctx: RunContext, call: ToolCall) {
  const owner = ctx.source.userComputerOwner;
  const devices = ctx.deps.userDevices;
  if (!owner || !devices) return call.finish({ error: USER_COMPUTER_UNAVAILABLE });
  const computers = (await devices.list(owner))
    .filter((device) => device.connected)
    .map((device) => ({
      computerId: device.deviceId,
      name: device.name,
      bound: device.bound === true,
    }));
  return call.finish({ computers });
}

class UncertainComputerResult extends Error {
  constructor() {
    super(UNCERTAIN);
  }
}

// Keep draining the stream for its exit status even after the output budget is spent.
async function* pairedCommandEvents(
  stream: AsyncIterable<ProcessEvent>,
  signal: AbortSignal,
  uncertain: UncertainComputerResult,
): AsyncGenerator<ProcessEvent> {
  let remaining = 1024 * 1024;
  let receivedOutput = false;
  let truncated = false;
  try {
    for await (const event of stream) {
      if (event.type === "exit") {
        if (truncated) yield { type: "stderr", data: "\nOutput truncated.\n" };
        yield event;
        return;
      }
      if (event.type !== "stdout" && event.type !== "stderr") continue;
      receivedOutput = true;
      const data = event.data.slice(0, remaining);
      remaining -= data.length;
      if (data.length < event.data.length) truncated = true;
      if (data) yield { ...event, data };
    }
  } catch (error) {
    if (signal.aborted || !receivedOutput) throw error;
    throw uncertain;
  }
  throw uncertain;
}

export async function userComputerShell(ctx: RunContext, call: ToolCall) {
  const { bot, runId } = ctx;
  const target = requestedComputer(call.args);
  if (target.error) return call.finish({ error: target.error });
  const connected = await connectedUserComputer(ctx, target.computerId);
  if (!connected)
    return call.finish({
      error: target.computerId ? TARGET_UNAVAILABLE : USER_COMPUTER_UNAVAILABLE,
    });
  const { owner, devices, deviceId } = connected;
  const { signal } = ctx.context;
  const parsed = shellArgs.safeParse(call.args);
  if (!parsed.success) return call.finish({ error: "Invalid shell arguments." });
  const { command } = parsed.data;
  try {
    signal.throwIfAborted();
    // The device only executes for a provisioned bot; provisioning is idempotent.
    await lastValue(
      devices.request(owner, { method: "provision", botId: bot.id, runId }, signal, deviceId),
    );
    signal.throwIfAborted();
    const environment = await lastValue(
      devices.request<HostComputerEnvironment>(
        owner,
        { method: "environment", botId: bot.id, runId },
        signal,
        deviceId,
      ),
    );
    signal.throwIfAborted();
    const uncertain = new UncertainComputerResult();
    const observed = await observeShellCommand(
      pairedCommandEvents(
        devices.request<ProcessEvent>(
          owner,
          {
            method: "execute",
            botId: bot.id,
            runId,
            command: {
              argv: nativeShellCommandArgv(command, environment),
              cwd: userComputerCwd(environment, call.args.cwd),
              timeoutMs: sandboxCommandTimeoutMs(),
            },
          },
          signal,
          deviceId,
        ),
        signal,
        uncertain,
      ),
      { secrets: ctx.secrets, uncertainError: uncertain },
    );
    if (!observed.completion) return call.finish(observed.result);
    void observed.completion.catch(() => undefined);
    const returned = await call.finish({ ...observed.result, notice: SHELL_STILL_RUNNING_NOTICE });
    if (isRunningShellCommand(returned)) call.observer?.onShellStillRunning?.(observed.completion);
    return returned;
  } catch (error) {
    if (signal.aborted || error instanceof UncertainComputerResult) throw error;
    const reason = redactSecrets(
      error instanceof Error ? error.message : "command failed",
      ctx.secrets,
    );
    return call.finish({ error: `The user's computer did not finish the command: ${reason}` });
  }
}

const screenActions = z.array(hostScreenAction).min(1).max(HOST_SCREEN_MAX_ACTIONS);

export function userComputerObserve(ctx: RunContext, call: ToolCall) {
  const query = typeof call.args.query === "string" ? call.args.query.trim() : "";
  return userComputerScreen(ctx, call, {
    method: "screenObserve",
    app: userComputerAppName(call.args.app),
    ...(query ? { query } : {}),
  });
}

export function userComputerAct(ctx: RunContext, call: ToolCall) {
  const actions = screenActions.safeParse(call.args.actions);
  if (!actions.success) {
    const issue = actions.error.issues[0];
    const where = issue?.path.length ? `actions.${issue.path.join(".")}: ` : "actions: ";
    return call.finish({ error: `${where}${issue?.message ?? "invalid"}` });
  }
  return userComputerScreen(ctx, call, {
    method: "screenAct",
    app: userComputerAppName(call.args.app),
    actions: actions.data,
  });
}

type ScreenRequest =
  | {
      method: "screenObserve";
      app: string;
      query?: string;
    }
  | {
      method: "screenAct";
      app: string;
      actions: HostScreenAction[];
    };

/** The device gets the app name the approval card showed, never the raw argument. */
async function userComputerScreen(ctx: RunContext, call: ToolCall, request: ScreenRequest) {
  if (!request.app) return call.finish({ error: "app must name an app on the user's computer." });
  const target = requestedComputer(call.args);
  if (target.error) return call.finish({ error: target.error });
  const connected = await connectedUserComputer(ctx, target.computerId);
  if (!connected)
    return call.finish({
      error: target.computerId ? TARGET_UNAVAILABLE : USER_COMPUTER_UNAVAILABLE,
    });
  const { owner, devices, deviceId } = connected;
  const { signal } = ctx.context;
  try {
    const value = await lastValue(
      devices.request<HostScreenObservation | HostScreenActResult>(
        owner,
        { ...request, botId: ctx.bot.id, runId: ctx.runId },
        signal,
        deviceId,
      ),
    );
    if (request.method === "screenObserve")
      return call.finish(screenToolResult(ctx, value as HostScreenObservation, "observed"));
    const acted = value as HostScreenActResult;
    const total = request.actions.length;
    if (!Number.isInteger(acted.completed) || acted.completed < 0 || acted.completed > total)
      throw new UncertainComputerResult();
    const note = `completed ${acted.completed} of ${total} action${total === 1 ? "" : "s"}${acted.error ? `; stopped: ${redactSecrets(acted.error, ctx.secrets)}` : ""}`;
    return call.finish(
      acted.observation
        ? screenToolResult(ctx, acted.observation, note)
        : { completed: acted.completed, ...(acted.error ? { error: note } : {}) },
    );
  } catch (error) {
    if (signal.aborted || error instanceof UncertainComputerResult) throw error;
    const reason = redactSecrets(
      error instanceof Error ? error.message : "screen control failed",
      ctx.secrets,
    );
    return call.finish({ error: `The user's computer did not finish: ${reason}` });
  }
}

/** Only the window's name and size are stored; the rows and screenshot reach the model alone. */
function screenToolResult(
  ctx: RunContext,
  observation: HostScreenObservation,
  note: string,
): AgentToolExecutionResult {
  const image = ctx.computer.acceptsImages ? observation.image : undefined;
  const details = {
    app: observation.app,
    ...(observation.title ? { title: redactSecrets(observation.title, ctx.secrets) } : {}),
    ...(image ? { width: image.width, height: image.height } : {}),
  };
  return {
    kind: "agent_tool_result",
    content: [
      {
        type: "text",
        text: `${note}\n${JSON.stringify(details)}\n${redactSecrets(observation.tree, ctx.secrets)}`,
      },
      ...(image ? [{ type: "image" as const, data: image.data, mimeType: image.mimeType }] : []),
    ],
    details,
  };
}
