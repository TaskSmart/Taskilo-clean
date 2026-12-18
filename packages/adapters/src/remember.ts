import type { AdapterContext, MemoryStore } from "@rakazo/adapter-kit";
import { MEMORY_REVISION_CONFLICT_ERROR } from "@rakazo/adapter-kit";
import { MEMORY_INDEX_PATH } from "@rakazo/contracts";
import { retry } from "@rakazo/core";
import { editMemory } from "./memory/memory-tools.js";

/** Edit the bot's index without overwriting facts saved by another writer. */
export async function rememberFact(
  memory: MemoryStore,
  input: { botId: string; content: string; oldText?: string; runId: string; threadId: string },
  context: AdapterContext,
) {
  return retry(
    async () => {
      const snapshot = await memory.read(
        { scope: "bot", botId: input.botId, path: MEMORY_INDEX_PATH },
        context,
      );
      const existing = snapshot.documents[0];
      const edit = editMemory(existing?.content ?? "", [
        {
          action: input.oldText ? (input.content === "" ? "remove" : "replace") : "add",
          content: input.content,
          old_text: input.oldText,
        },
      ]);
      if ("error" in edit) return edit;
      if (edit.content === (existing?.content ?? "")) return { ok: true as const };
      await memory.commit(
        {
          scope: "bot",
          botId: input.botId,
          path: MEMORY_INDEX_PATH,
          content: edit.content,
          expectedRevision: existing?.revision ?? 0,
          sourceRunId: input.runId,
          sourceThreadId: input.threadId,
        },
        context,
      );
      return { ok: true as const };
    },
    {
      attempts: 3,
      delayMs: 0,
      signal: context.signal,
      retryable: (error) =>
        error instanceof Error && error.message === MEMORY_REVISION_CONFLICT_ERROR,
    },
  );
}
