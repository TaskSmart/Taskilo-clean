import type { LocalAgentEvent } from "@rakazo/contracts/local-agent";
import type { RuntimeId } from "./discovery.js";
import { isNativeSessionId } from "./runtimes.js";

export type ParsedEvent = LocalAgentEvent extends infer Event
  ? Event extends LocalAgentEvent
    ? Pick<Event, "type" | "payload">
    : never
  : never;

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 65_536) : "";
}
function id(value: unknown, fallback: string): string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(value)
    ? value
    : fallback;
}
function count(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0;
}

/** Provider data never supplies run scope, sequence, timestamps, or commands. */
export class RuntimeStream {
  nativeSessionId: string | null = null;
  completed = false;
  failed = false;
  sessionMissing = false;
  private serial = 0;
  private readonly messages = new Map<number, string>();
  private readonly codexText = new Map<string, string>();

  constructor(
    private readonly runtime: RuntimeId,
    private readonly emit: (event: ParsedEvent) => void,
  ) {}

  diagnostic(line: string): void {
    if (/(?:session|thread).*(?:not found|missing)|no (?:saved )?session.*found/i.test(line)) {
      this.sessionMissing = true;
    }
  }

  push(line: string): void {
    if (!line.trim()) return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error("Malformed CLI event");
    }
    const event = record(value);
    if (typeof event.type !== "string") throw new Error("Malformed CLI event");
    if (this.runtime === "codex") this.codex(event);
    else this.claude(event);
  }

  private capture(value: unknown) {
    if (value === undefined) return;
    if (!isNativeSessionId(value)) throw new Error("Invalid native session");
    if (this.nativeSessionId && this.nativeSessionId !== value)
      throw new Error("Native session changed during turn");
    this.nativeSessionId = value;
  }

  private usage(value: unknown) {
    const usage = record(value);
    this.emit({
      type: "usage.updated",
      payload: {
        inputTokens: Math.min(
          Number.MAX_SAFE_INTEGER,
          count(usage.input_tokens) + count(usage.cache_read_input_tokens),
        ),
        outputTokens: count(usage.output_tokens),
      },
    });
  }

  private codex(event: Record<string, unknown>) {
    switch (event.type) {
      case "thread.started":
        this.capture(event.thread_id);
        break;
      case "item.started":
      case "item.updated":
      case "item.completed": {
        const item = record(event.item);
        const itemId = id(item.id, `item-${++this.serial}`);
        if (item.type === "agent_message") {
          const content = text(item.text);
          if (event.type === "item.completed") {
            this.emit({
              type: "assistant.completed",
              payload: { messageId: itemId, text: content },
            });
            this.codexText.delete(itemId);
          } else {
            const previous = this.codexText.get(itemId) ?? "";
            if (content.startsWith(previous) && content.length > previous.length) {
              this.emit({
                type: "assistant.delta",
                payload: { messageId: itemId, text: content.slice(previous.length) },
              });
            }
            this.codexText.set(itemId, content);
          }
        } else if (item.type === "todo_list" && Array.isArray(item.items)) {
          this.emit({
            type: "plan.updated",
            payload: {
              steps: item.items.slice(0, 100).map((entry) => {
                const step = record(entry);
                return {
                  text: text(step.text) || "Step",
                  status: step.completed ? ("completed" as const) : ("pending" as const),
                };
              }),
            },
          });
        } else if (
          ["command_execution", "mcp_tool_call", "web_search", "file_change"].includes(
            String(item.type),
          )
        ) {
          const name = String(item.type);
          if (event.type === "item.started")
            this.emit({
              type: "tool.started",
              payload: {
                toolCallId: itemId,
                name,
                title: name,
              },
            });
          else if (event.type === "item.updated")
            this.emit({
              type: "tool.progress",
              payload: {
                toolCallId: itemId,
                text: text(item.aggregated_output),
              },
            });
          else
            this.emit({
              type: "tool.completed",
              payload: {
                toolCallId: itemId,
                outcome:
                  item.status === "failed" ||
                  (typeof item.exit_code === "number" && item.exit_code !== 0)
                    ? "failed"
                    : "succeeded",
                text: text(item.aggregated_output),
              },
            });
          if (
            item.type === "file_change" &&
            event.type === "item.completed" &&
            Array.isArray(item.changes)
          ) {
            for (const entry of item.changes.slice(0, 100)) {
              const change = record(entry);
              const file = text(change.path);
              // Only relative paths cross the public contract. Absolute paths stay host-local.
              if (
                !file ||
                /^(?:[/\\]|[a-zA-Z]:)/.test(file) ||
                file.split("/").some((part) => !part || part === "." || part === "..") ||
                file.includes("\\")
              )
                continue;
              this.emit({
                type: "file.changed",
                payload: {
                  path: file,
                  change:
                    change.kind === "add"
                      ? "created"
                      : change.kind === "delete"
                        ? "deleted"
                        : "modified",
                },
              });
            }
          }
        }
        break;
      }
      case "turn.completed":
        this.usage(event.usage);
        this.completed = true;
        break;
      case "error":
      case "turn.failed": {
        this.failed = true;
        this.sessionMissing = /session.*(?:not found|missing)|no.*session|thread.*not found/i.test(
          JSON.stringify(event),
        );
        break;
      }
      case "turn.started":
        break;
      default:
        this.emit({ type: "run.warning", payload: { code: "protocol_error" } });
    }
  }

  private claude(event: Record<string, unknown>) {
    this.capture(event.session_id);
    switch (event.type) {
      case "system":
        break;
      case "stream_event": {
        const part = record(event.event);
        const index = count(part.index);
        if (part.type === "content_block_start")
          this.messages.set(index, `message-${++this.serial}`);
        if (part.type === "content_block_delta") {
          const delta = record(part.delta);
          if (delta.type === "text_delta")
            this.emit({
              type: "assistant.delta",
              payload: {
                messageId: this.messages.get(index) ?? "message-1",
                text: text(delta.text),
              },
            });
        }
        break;
      }
      case "assistant": {
        const message = record(event.message);
        if (!Array.isArray(message.content)) throw new Error("Invalid assistant content");
        for (const [index, block] of message.content.entries()) {
          const content = record(block);
          if (content.type === "tool_use")
            this.emit({
              type: "tool.started",
              payload: {
                toolCallId: id(content.id, `tool-${++this.serial}`),
                name: text(content.name).slice(0, 256) || "tool",
                title: text(content.name).slice(0, 256) || "Tool",
              },
            });
          if (content.type === "text")
            this.emit({
              type: "assistant.completed",
              payload: {
                messageId: this.messages.get(index) ?? id(message.id, `message-${++this.serial}`),
                text: text(content.text),
              },
            });
        }
        break;
      }
      case "result": {
        this.failed = event.is_error === true || event.subtype !== "success";
        this.sessionMissing =
          this.failed && /session.*(?:not found|missing)|no.*session/i.test(JSON.stringify(event));
        this.completed = !this.failed;
        this.usage(event.usage);
        break;
      }
      case "user": {
        const message = record(event.message);
        if (Array.isArray(message.content))
          for (const entry of message.content.slice(0, 100)) {
            const result = record(entry);
            if (result.type === "tool_result")
              this.emit({
                type: "tool.completed",
                payload: {
                  toolCallId: id(result.tool_use_id, `tool-${++this.serial}`),
                  outcome: result.is_error ? "failed" : "succeeded",
                  text: text(result.content),
                },
              });
          }
        break;
      }
      default:
        this.emit({ type: "run.warning", payload: { code: "protocol_error" } });
    }
  }
}
