import type {
  AdapterContext,
  AgentRunRequest,
  AgentToolCompletion,
  ArtifactStore,
} from "@rakazo/adapter-kit";
import type { MessageBlock, ToolHistory, ToolStepCall } from "@rakazo/contracts";
import {
  STEP_SCREENSHOT_MIME_TYPES,
  storedImageMimeType,
  ToolHistorySchema,
} from "@rakazo/contracts";
import { isRecord, redactSecrets, TOOL_STEP_CALLS_KEPT, withToolHistory } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { isForeignKeyViolation } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { redactToolArgsForReview } from "../../approvals/auto-review.js";
import { SHOW_COACH_SUMMARY } from "../../coach/coach-summary.tool-definition.js";

import { sanitizeConnectorError } from "../../integrations/connector-safety.js";
import { PICTURE_READING_TOOLS } from "../../media/tool-result-image.js";
import { READ_MEETING_TRANSCRIPT } from "../../meetings/meeting-chat.tool-definition.js";
import {
  mapTurnTranscript,
  turnTranscriptResults,
} from "../../runtime/pi/pi-runtime-transcript.js";
import { sanitizeSensitiveText } from "../../sensitive-text.js";

import { storeStepScreenshot } from "../../storage/thread-artifacts.js";

import type { ReplyState, RunContext } from "../assembly/run-context.js";

import { toolCompletionOutcome } from "./tool-completion-audit.js";

/**
 * The most of one call's result, or of any one text in its arguments, kept for later turns. The
 * bound is applied once, when the reply is saved, so the replay of a reply never changes.
 */
export const TOOL_CALL_TEXT_MAX_CHARS = 1000;

/** The most of all results one reply keeps; later results get what is left, then none. */
export const TOOL_REPLY_RESULTS_MAX_CHARS = 8000;

const TOOL_RESULT_MIN_CHARS = 200;

/** Lists and nesting in arguments are kept generously; only pathological shapes are bounded. */
const ARGUMENT_ITEMS_MAX = 100;

const ARGUMENT_DEPTH_MAX = 8;

/** Stands in for an image a call returned; replay says what the bot wrote after seeing it. */
export const IMAGE_NOT_KEPT = "[image not kept]";

/** A JSON field whose name says it holds a credential, with its string value. */
const CREDENTIAL_FIELD =
  /("[\w-]*(?:api[_-]?key|token|password|passwd|secret|authorization|credential)[\w-]*"\s*:\s*)"(?:[^"\\]|\\.)*"/gi;

function cleanToolText(text: string, secrets: string[]): string {
  return sanitizeSensitiveText(redactSecrets(text, secrets)).replace(
    CREDENTIAL_FIELD,
    '$1"[redacted]"',
  );
}

const notKept = (chars: number) => `\n… [${chars} characters not kept] …\n`;

/** Replay also accepts earlier results whose omission marker was outside the budget. */
export const TOOL_CALL_SAVED_TEXT_MAX_CHARS =
  TOOL_CALL_TEXT_MAX_CHARS + notKept(Number.MAX_SAFE_INTEGER).length;

/** Redact before cutting so neither edge can expose part of a credential. */
export function bounded(text: string, max: number, secrets: string[] = []): string {
  if (max <= 0) return "";
  const clean = cleanToolText(text, secrets);
  if (clean.length <= max) return clean;
  // Include the omission marker in the budget, even when its count gains a digit.
  let omitted = clean.length - max;
  let marker = notKept(omitted);
  while (omitted !== clean.length - max + marker.length) {
    omitted = clean.length - max + marker.length;
    marker = notKept(omitted);
  }
  if (marker.length >= max) return marker.length === max ? marker : "…";
  const kept = max - marker.length;
  const head = Math.floor(kept * 0.7);
  return clean.slice(0, head) + marker + clean.slice(clean.length - (kept - head));
}

function keptArgument(value: unknown, depth: number, secrets: string[]): unknown {
  if (typeof value === "string") return bounded(value, TOOL_CALL_TEXT_MAX_CHARS, secrets);
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= ARGUMENT_DEPTH_MAX) return "[nested too deep to keep]";
  if (Array.isArray(value))
    return value.slice(0, ARGUMENT_ITEMS_MAX).map((item) => keptArgument(item, depth + 1, secrets));
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, ARGUMENT_ITEMS_MAX)
        .map(([key, item]) => [key, keptArgument(item, depth + 1, secrets)]),
    );
  return undefined;
}

/**
 * A call's arguments as the model sent them, for later turns to replay: the run's secrets and
 * credential-like keys redacted as for an approval review, and only very long texts bounded.
 */
export function keptToolArguments(args: unknown, secrets: string[]): string {
  if (!args || typeof args !== "object" || Array.isArray(args)) return "{}";
  const kept = JSON.stringify(
    keptArgument(redactToolArgsForReview(args as Record<string, unknown>, secrets), 0, secrets),
  );
  return kept.length <= 16000
    ? kept
    : JSON.stringify({ omitted: "arguments exceed retained size" });
}

/** Tools whose results carry secret values or their names are not kept. */
const SECRET_TOOL = /secret/i;

/** What the model read back from a call (or its error), redacted and bounded to `max`. */
export function keptToolResult(
  completion: AgentToolCompletion,
  secrets: string[],
  max = TOOL_CALL_TEXT_MAX_CHARS,
): string | undefined {
  // Re-read meeting transcripts through their access policy, including after deletion.
  if (
    completion.paused ||
    SECRET_TOOL.test(completion.name) ||
    completion.name === SHOW_COACH_SUMMARY ||
    completion.name === READ_MEETING_TRANSCRIPT
  )
    return undefined;
  let text: string;
  if (completion.error !== undefined) text = sanitizeConnectorError(completion.error, secrets);
  else {
    const content = isRecord(completion.result) ? completion.result.content : undefined;
    if (!Array.isArray(content)) {
      try {
        text =
          typeof completion.result === "string"
            ? completion.result
            : (JSON.stringify(completion.result) ?? "");
      } catch {
        return undefined;
      }
    } else
      text = content
        .map((part: { type?: unknown; text?: unknown }) =>
          part?.type === "text" && typeof part.text === "string"
            ? part.text
            : part?.type === "image"
              ? IMAGE_NOT_KEPT
              : "",
        )
        .filter(Boolean)
        .join("\n");
  }
  const whole = text.trim();
  return whole ? bounded(whole, max, secrets) : undefined;
}

export const TOOL_SCREENSHOT_MAX_BYTES = 8 * 1024 * 1024;

/** Only direct owner chat turns may receive hidden evidence. Unknown triggers fail closed. */
export function runReplaysToolHistory(
  trigger: string,
  source: {
    fromUser: boolean;
    nonOwnerChat: boolean;
  },
): boolean {
  return (
    !source.nonOwnerChat &&
    (trigger === "call_end" || ((trigger === "user" || trigger === "follow_up") && source.fromUser))
  );
}

/** Parse only bounded, structurally valid stored history, never arbitrary client blocks. */
export function historyToolSegments(
  blocks: MessageBlock[],
  raw: string | null | undefined,
): AgentRunRequest["history"][number]["segments"] {
  if (!raw || raw.length > 750000) return undefined;
  let history: ToolHistory;
  try {
    history = ToolHistorySchema.parse(JSON.parse(raw));
  } catch {
    return undefined;
  }
  return withToolHistory(blocks, history).flatMap<
    NonNullable<AgentRunRequest["history"][number]["segments"]>[number]
  >((block) =>
    block.kind === "steps"
      ? [{ steps: block.steps }]
      : block.kind === "text"
        ? [{ text: block.text }]
        : [],
  );
}

/**
 * The runtime's record of a turn as the reply keeps it: tool arguments and results cleaned as
 * kept calls are, the run's secrets redacted everywhere, and none for a turn that used a tool
 * whose results are never kept.
 */
export function keptTurnTranscript(transcript: string, secrets: string[]): string | undefined {
  return mapTurnTranscript(
    transcript,
    (text, kind) =>
      kind === "arguments" || kind === "result"
        ? cleanToolText(text, secrets)
        : redactSecrets(text, secrets),
    (name) => name !== SHOW_COACH_SUMMARY && !SECRET_TOOL.test(name),
    (args) => redactToolArgsForReview(args, secrets),
  );
}

/** Adds a finished call's result to the call its step keeps, within the reply's result budget. */
export function keepToolStepResult(
  reply: Pick<
    ReplyState,
    "toolStepCalls" | "keptResultChars" | "latestScreenshot" | "earlyCompletions"
  >,
  completion: AgentToolCompletion,
  secrets: string[],
): void {
  const call = reply.toolStepCalls.get(completion.executionId);
  if (!call) {
    // A fast call can finish before its own call event is handled; that handler keeps it then.
    reply.earlyCompletions ??= new Map();
    reply.earlyCompletions.set(completion.executionId, completion);
    return;
  }
  // An error, an error result or a non-zero exit, as the step's outcome counts it.
  const failed = toolCompletionOutcome(completion) === "failed" ? ({ failed: true } as const) : {};
  const left = TOOL_REPLY_RESULTS_MAX_CHARS - reply.keptResultChars;
  // Once the reply's budget is spent, later calls keep how they ended but not what they returned.
  const result =
    left >= TOOL_RESULT_MIN_CHARS
      ? keptToolResult(completion, secrets, Math.min(TOOL_CALL_TEXT_MAX_CHARS, left))
      : undefined;
  if (result !== undefined) reply.keptResultChars += result.length;
  const image = screenshotOf(completion);
  if (image) reply.latestScreenshot = { executionId: completion.executionId, ...image };
  reply.toolStepCalls.set(completion.executionId, {
    ...call,
    ...(result === undefined ? {} : { result }),
    ...failed,
  });
}

export function historyReplaysOutsideContent(history: AgentRunRequest["history"]): boolean {
  return history.some(
    (entry) =>
      Boolean(turnTranscriptResults(entry.transcript)?.length) ||
      entry.segments?.some(
        (segment) =>
          "steps" in segment &&
          segment.steps.some((step) =>
            step.calls?.some((call) => call.result !== undefined || call.image !== undefined),
          ),
      ),
  );
}

type Screenshot = {
  executionId: string;
  mimeType: string;
  data: Uint8Array;
};

/** Reply-local capture: callbacks may finish before the runtime emits their call event. */
export function createToolStepCapture() {
  const calls = new Map<string, ToolStepCall>();
  const early = new Map<string, AgentToolCompletion>();
  const completed = new Set<string>();
  let keptResultChars = 0;
  let latestScreenshot: Screenshot | undefined;
  const capture = {
    calls,
    called(id: string, name: string, args: unknown, secrets: string[]) {
      if (calls.has(id) || calls.size >= TOOL_STEP_CALLS_KEPT) return;
      calls.set(id, {
        arguments: SECRET_TOOL.test(name) ? "{}" : keptToolArguments(args, secrets),
      });
      const pending = early.get(id);
      if (pending) {
        early.delete(id);
        capture.finished(pending, secrets);
      }
    },
    finished(completion: AgentToolCompletion, secrets: string[]) {
      const call = calls.get(completion.executionId);
      if (!call) {
        if (early.size < TOOL_STEP_CALLS_KEPT) early.set(completion.executionId, completion);
        return;
      }
      if (completed.has(completion.executionId)) return;
      completed.add(completion.executionId);
      const left = TOOL_REPLY_RESULTS_MAX_CHARS - keptResultChars;
      const result =
        left >= TOOL_RESULT_MIN_CHARS
          ? keptToolResult(completion, secrets, Math.min(TOOL_CALL_TEXT_MAX_CHARS, left))
          : undefined;
      if (result !== undefined) keptResultChars += result.length;
      calls.set(completion.executionId, {
        ...call,
        ...(result === undefined ? {} : { result }),
        ...(toolCompletionOutcome(completion) === "failed" ? { failed: true } : {}),
      });
      if (completion.paused || completion.error !== undefined || SECRET_TOOL.test(completion.name))
        return;
      const content = isRecord(completion.result) ? completion.result.content : undefined;
      if (!Array.isArray(content)) return;
      const part = content.findLast((item) => item?.type === "image");
      const mimeType =
        typeof part?.mimeType === "string" ? storedImageMimeType(part.mimeType) : undefined;
      if (
        !mimeType ||
        typeof part?.data !== "string" ||
        part.data.length > Math.ceil(TOOL_SCREENSHOT_MAX_BYTES / 3) * 4
      )
        return;
      const data = new Uint8Array(Buffer.from(part.data, "base64"));
      if (!data.byteLength || data.byteLength > TOOL_SCREENSHOT_MAX_BYTES) return;
      latestScreenshot = { executionId: completion.executionId, mimeType, data };
    },
    async saveScreenshot(
      deps: {
        prisma: PrismaClient;
        artifacts?: ArtifactStore;
      },
      owner: {
        spaceId: string;
        userId: string;
        botId: string;
        groupId?: string;
        runId: string;
      },
    ) {
      const shot = latestScreenshot;
      latestScreenshot = undefined;
      if (!shot || !deps.artifacts) return;
      try {
        const artifactId = await storeStepScreenshot(
          { ...deps, artifacts: deps.artifacts },
          {
            ...owner,
            operationId: `${owner.runId}:${shot.executionId}:screenshot`,
            image: shot,
          },
        );
        // Only the latest screenshot of this saved reply is replayed.
        for (const [id, call] of calls) {
          const { image: _image, ...rest } = call;
          calls.set(id, id === shot.executionId ? { ...rest, image: { artifactId } } : rest);
        }
      } catch (error) {
        getLogger().error("step screenshot save", error);
      }
    },
  };
  return capture;
}

/** Hydrate at most one retained screenshot, only within the run's existing vision budget. */
export async function withLatestToolScreenshot(
  deps: {
    prisma: PrismaClient;
    artifacts?: ArtifactStore;
  },
  history: AgentRunRequest["history"],
  context: AdapterContext & {
    botId: string;
  },
  options: {
    maxImages?: number;
    maxBytes?: number;
  } = {},
): Promise<AgentRunRequest["history"]> {
  if (!deps.artifacts) return history;
  const images = history.flatMap((entry) => entry.images ?? []);
  const leftImages = (options.maxImages ?? Number.POSITIVE_INFINITY) - images.length;
  const leftBytes = Math.min(
    TOOL_SCREENSHOT_MAX_BYTES,
    (options.maxBytes ?? TOOL_SCREENSHOT_MAX_BYTES) -
      images.reduce((sum, image) => sum + image.data.byteLength, 0),
  );
  if (leftImages <= 0 || leftBytes <= 0) return history;
  let latest:
    | {
        index: number;
        artifactId: string;
      }
    | undefined;
  for (const [index, entry] of history.entries()) {
    if (entry.role !== "assistant" || entry.speaker) continue;
    for (const segment of entry.segments ?? []) {
      if (!("steps" in segment)) continue;
      for (const step of segment.steps)
        for (const call of step.calls ?? [])
          if (call.image) latest = { index, artifactId: call.image.artifactId };
    }
  }
  if (!latest) return history;
  try {
    const row = await deps.prisma.artifact.findFirst({
      where: {
        id: latest.artifactId,
        spaceId: context.spaceId,
        userId: context.userId,
        botId: context.botId,
        groupId: null,
        mimeType: { in: [...STEP_SCREENSHOT_MIME_TYPES] },
      },
      select: { storageKey: true, size: true, mimeType: true },
    });
    const mimeType = row && storedImageMimeType(row.mimeType);
    if (!row || !mimeType || row.size > leftBytes) return history;
    const data = await deps.artifacts.get(row.storageKey, context);
    if (!data.byteLength || data.byteLength > leftBytes) return history;
    return history.map((entry, index) =>
      index === latest.index
        ? { ...entry, images: [{ name: "screenshot", mimeType, data }] }
        : entry,
    );
  } catch {
    return history;
  }
}

/** The kept results replayed history hands the model, oldest first. */
export function historyToolResults(history: AgentRunRequest["history"]): unknown[] {
  return history.flatMap(
    (entry) =>
      // A stored turn replays its results whole, so those are what the model reads. One that
      // cannot be read replays from the reply's kept results.
      turnTranscriptResults(entry.transcript) ??
      (entry.segments ?? []).flatMap((segment) =>
        "steps" in segment
          ? segment.steps.flatMap((step) =>
              (step.calls ?? []).flatMap((call) =>
                call.result === undefined ? [] : [call.result],
              ),
            )
          : [],
      ),
  );
}

/** The image a call returned (a screenshot), when it is one this product stores. */
function screenshotOf(completion: AgentToolCompletion) {
  if (
    completion.paused ||
    completion.error !== undefined ||
    SECRET_TOOL.test(completion.name) ||
    completion.name === SHOW_COACH_SUMMARY ||
    PICTURE_READING_TOOLS.has(completion.name)
  )
    return undefined;
  const content = isRecord(completion.result) ? completion.result.content : undefined;
  if (!Array.isArray(content)) return undefined;
  const part = content.findLast((item: { type?: unknown }) => item?.type === "image") as
    | {
        data?: unknown;
        mimeType?: unknown;
      }
    | undefined;
  const mimeType =
    typeof part?.mimeType === "string" ? storedImageMimeType(part.mimeType) : undefined;
  if (!mimeType || typeof part?.data !== "string") return undefined;
  return { mimeType, data: new Uint8Array(Buffer.from(part.data, "base64")) };
}

/**
 * Saves the screenshot the reply's last image-returning call took, and points that call at it, so
 * a later turn replays the reply with the image as the bot saw it. Saved once, with the reply, so
 * the stored reply (and its replay) never changes afterwards. A failed save leaves the call as
 * `[image not kept]`, as before.
 */
export async function saveLatestStepScreenshot(ctx: RunContext): Promise<void> {
  const { reply } = ctx.state;
  const shot = reply.latestScreenshot;
  reply.latestScreenshot = undefined;
  const call = shot && reply.toolStepCalls.get(shot.executionId);
  if (!shot || !call || !ctx.deps.artifacts) return;
  try {
    const artifactId = await storeStepScreenshot(
      { prisma: ctx.deps.prisma, artifacts: ctx.deps.artifacts },
      {
        spaceId: ctx.run.spaceId,
        userId: ctx.run.userId,
        botId: ctx.bot.id,
        groupId: ctx.thread.groupId ?? undefined,
        runId: ctx.runId,
        operationId: `${ctx.runId}:${shot.executionId}:screenshot`,
        image: shot,
      },
    );
    reply.toolStepCalls.set(shot.executionId, { ...call, image: { artifactId } });
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      const bot = await bestEffort(
        "check the screenshot's bot after a rejected save",
        ctx.deps.prisma.bot.findUnique({
          where: { id: ctx.bot.id, spaceId: ctx.run.spaceId },
          select: { id: true },
        }),
      );
      if (bot === null) return;
    }
    getLogger().error("step screenshot save", error);
  }
}
