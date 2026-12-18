import type { AgentMessage } from "@earendil-works/pi-agent-core";

import type { Message, ToolCall } from "@earendil-works/pi-ai";

import type { AgentRunModel } from "@rakazo/adapter-kit";

import { TRANSCRIPT_RESULT_OMITTED } from "../../meetings/meeting-chat.prompt.js";

import { READ_MEETING_TRANSCRIPT } from "../../meetings/meeting-chat.tool-definition.js";

import { withoutThinkingFrom } from "../../runtime/thinking-signatures.js";

export interface ComputerModeSelection {
  provider: string;
  id: string;
  connectionId?: string;
  auth: "oauth" | "api-key";
  thinkingLevel?: AgentRunModel["thinkingLevel"];
}

export interface ComputerModeCheckpoint {
  version: 1;
  mode: "main" | "computer";
  main: ComputerModeSelection;
  computer: ComputerModeSelection;
}

/** Internal, versioned transcript; never a client event payload. */
export interface TurnCheckpoint {
  version: 1;

  /** Credential-free role state; absent on legacy checkpoints. */
  computerMode?: ComputerModeCheckpoint;

  selection?: ComputerModeSelection;

  provider: string;

  model: string;

  systemPrompt: string;

  pendingToolCallId: string;

  messages: Message[];

  historyMessageIds?: string[];
  /** Connector tool IDs shown by find_tool and the connector that owns each one. */
  foundConnectorTools?: [id: string, connectorId: string][];
  /** The instructions the saved system prompt was built from; own writes resume guarding on it. */
  ownInstructionsBaseline?: string;

  /** Executor-assigned occurrences include canonical arguments and the paused call. */
  effectOccurrences?: Array<{
    executionId: string;
    fingerprint: string;
    occurrence: number;
  }>;

  /** Tool calls the turn made before it was saved; the resumed turn counts on from here. */
  toolCallCount?: number;

  /** The reply so far, saved only when the turn was handed back between steps. */
  reply?: unknown;

  /** Only explicit sequential checkpoints guarantee an unstarted tail. */
  executionMode?: "parallel" | "sequential";
}

export function serializeTurnCheckpoint(checkpoint: TurnCheckpoint): string {
  return JSON.stringify({
    ...checkpoint,
    messages: checkpoint.messages.map(withoutSavedMeetingResult),
  });
}

export function validComputerSelection(
  value: ComputerModeSelection | undefined,
): value is ComputerModeSelection {
  return Boolean(
    value &&
      typeof value.provider === "string" &&
      value.provider &&
      typeof value.id === "string" &&
      value.id &&
      (value.connectionId === undefined ||
        (typeof value.connectionId === "string" && value.connectionId)) &&
      (value.auth === "oauth" || value.auth === "api-key") &&
      (value.thinkingLevel == null ||
        ["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(value.thinkingLevel)),
  );
}

export function sameModelIdentity(a: ComputerModeSelection, b: ComputerModeSelection): boolean {
  return (
    a.provider === b.provider &&
    a.id === b.id &&
    a.connectionId === b.connectionId &&
    a.auth === b.auth
  );
}

export function validComputerMode(
  state: ComputerModeCheckpoint | undefined,
): state is ComputerModeCheckpoint {
  return Boolean(
    state &&
      state.version === 1 &&
      (state.mode === "main" || state.mode === "computer") &&
      validComputerSelection(state.main) &&
      state.main.connectionId &&
      validComputerSelection(state.computer) &&
      state.computer.connectionId,
  );
}

/** Resolve these identities through current owner-scoped credentials; never serialize credentials. */
export function turnCheckpointSelection(blob: string): ComputerModeSelection {
  const saved = restoreTurnCheckpoint(blob, { provider: "", id: "" });
  if (!validComputerSelection(saved.selection)) throw new Error("Pinned turn model is unavailable");
  return saved.computerMode?.main ?? saved.selection;
}

/** Keep the wire result paired with its call while leaving the transcript in its authorized store. */
export function withoutSavedMeetingResult<T extends AgentMessage>(message: T): T {
  if (message.role !== "toolResult" || message.toolName !== READ_MEETING_TRANSCRIPT) return message;
  return {
    ...message,
    content: [{ type: "text", text: TRANSCRIPT_RESULT_OMITTED }],
    details: undefined,
  };
}

export function restoreTurnCheckpoint(
  blob: string,
  model: Pick<AgentRunModel, "provider" | "id">,
): TurnCheckpoint {
  const checkpoint = JSON.parse(blob) as TurnCheckpoint;
  if (
    checkpoint?.version !== 1 ||
    (checkpoint.executionMode !== undefined &&
      checkpoint.executionMode !== "parallel" &&
      checkpoint.executionMode !== "sequential") ||
    (checkpoint.effectOccurrences !== undefined &&
      (!Array.isArray(checkpoint.effectOccurrences) ||
        !checkpoint.effectOccurrences.every(
          (entry) =>
            entry &&
            typeof entry.executionId === "string" &&
            entry.executionId &&
            typeof entry.fingerprint === "string" &&
            entry.fingerprint &&
            Number.isSafeInteger(entry.occurrence) &&
            entry.occurrence >= 0,
        ))) ||
    (checkpoint.toolCallCount !== undefined &&
      (!Number.isSafeInteger(checkpoint.toolCallCount) || checkpoint.toolCallCount < 0)) ||
    typeof checkpoint.systemPrompt !== "string" ||
    typeof checkpoint.provider !== "string" ||
    typeof checkpoint.model !== "string" ||
    typeof checkpoint.pendingToolCallId !== "string" ||
    !Array.isArray(checkpoint.messages) ||
    !checkpoint.messages.every(
      (message) => message && ["assistant", "user", "system", "toolResult"].includes(message.role),
    ) ||
    (checkpoint.foundConnectorTools !== undefined &&
      (!Array.isArray(checkpoint.foundConnectorTools) ||
        !checkpoint.foundConnectorTools.every(
          (entry) =>
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            typeof entry[1] === "string",
        )))
  ) {
    throw new Error("Unsupported turn checkpoint");
  }
  const { computerMode, selection } = checkpoint;
  if (computerMode !== undefined) {
    if (
      !validComputerMode(computerMode) ||
      !validComputerSelection(selection) ||
      !sameModelIdentity(computerMode[computerMode.mode], selection) ||
      computerMode[computerMode.mode].thinkingLevel !== selection.thinkingLevel
    )
      throw new Error("Unsupported computer mode checkpoint");
  } else if (selection !== undefined && !validComputerSelection(selection)) {
    throw new Error("Pinned turn model is unavailable");
  }
  const messages = checkpoint.messages.map(withoutSavedMeetingResult);
  while (messages.at(-1)?.role === "assistant") {
    const tail = messages.at(-1)!;
    if (tail.role !== "assistant" || (tail.stopReason !== "aborted" && tail.stopReason !== "error"))
      break;
    messages.pop();
  }
  return {
    ...checkpoint,
    messages:
      checkpoint.provider === model.provider && checkpoint.model === model.id
        ? messages
        : withoutThinkingFrom(messages, 0),
  };
}

/** Match results in transcript order: wire IDs may repeat in later responses. */
export function unresolvedTurnCheckpointCalls(messages: Message[]): ToolCall[] {
  const pending = new Map<string, ToolCall>();
  for (const message of messages) {
    if (message.role === "assistant") {
      for (const call of message.content) if (call.type === "toolCall") pending.set(call.id, call);
    } else if (message.role === "toolResult") {
      pending.delete(message.toolCallId);
    }
  }
  return [...pending.values()];
}
