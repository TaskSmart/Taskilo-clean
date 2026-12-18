import type { AdapterContext, MemoryStore } from "@rakazo/adapter-kit";
import { MEMORY_REVISION_CONFLICT_ERROR } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { rememberFact } from "./remember.js";

const context: AdapterContext = {
  operationId: "r",
  traceId: "r",
  userId: "u",
  spaceId: "s",
  signal: new AbortController().signal,
};
const input = { botId: "b", content: "new fact", runId: "r", threadId: "t" };
function setup() {
  const read = vi.fn().mockResolvedValue({
    documents: [{ id: "m", path: "MEMORY.md", content: "old fact\n", revision: 2 }],
  });
  const commit = vi.fn().mockResolvedValue({ revision: 3 });
  return { read, commit, memory: { read, commit } as unknown as MemoryStore };
}
describe("remember index edits", () => {
  it("appends without losing old facts and binds the revision, actor and provenance", async () => {
    const f = setup();
    expect(await rememberFact(f.memory, input, context)).toEqual({ ok: true });
    expect(f.read).toHaveBeenCalledWith({ scope: "bot", botId: "b", path: "MEMORY.md" }, context);
    expect(f.commit).toHaveBeenCalledWith(
      {
        scope: "bot",
        botId: "b",
        path: "MEMORY.md",
        content: "old fact\nnew fact\n",
        expectedRevision: 2,
        sourceRunId: "r",
        sourceThreadId: "t",
      },
      context,
    );
  });
  it("re-reads and reapplies after a concurrent save instead of losing it", async () => {
    const f = setup();
    f.commit.mockRejectedValueOnce(new Error(MEMORY_REVISION_CONFLICT_ERROR));
    f.read
      .mockResolvedValueOnce({ documents: [{ content: "old fact\n", revision: 2 }] })
      .mockResolvedValue({ documents: [{ content: "old fact\nconcurrent fact\n", revision: 3 }] });
    await rememberFact(f.memory, input, context);
    expect(f.commit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: "old fact\nconcurrent fact\nnew fact\n",
        expectedRevision: 3,
      }),
      context,
    );
  });
  it("stops after three conflicts and propagates other store failures", async () => {
    const f = setup();
    f.commit.mockRejectedValue(new Error(MEMORY_REVISION_CONFLICT_ERROR));
    await expect(rememberFact(f.memory, input, context)).rejects.toThrow(
      MEMORY_REVISION_CONFLICT_ERROR,
    );
    expect(f.commit).toHaveBeenCalledTimes(3);
    f.commit.mockClear().mockRejectedValue(new Error("unavailable"));
    await expect(rememberFact(f.memory, input, context)).rejects.toThrow("unavailable");
    expect(f.commit).toHaveBeenCalledOnce();
  });
  it("does not write duplicate facts, ambiguous edits or over-budget additions", async () => {
    const f = setup();
    expect(await rememberFact(f.memory, { ...input, content: "old fact" }, context)).toEqual({
      ok: true,
    });
    expect(await rememberFact(f.memory, { ...input, oldText: "absent" }, context)).toEqual(
      expect.objectContaining({ error: expect.any(String) }),
    );
    expect(await rememberFact(f.memory, { ...input, content: "a".repeat(4097) }, context)).toEqual(
      expect.objectContaining({ error: expect.any(String) }),
    );
    expect(f.commit).not.toHaveBeenCalled();
  });
  it("corrects or removes a unique entry", async () => {
    const f = setup();
    await rememberFact(f.memory, { ...input, oldText: "old fact" }, context);
    expect(f.commit).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "new fact\n" }),
      context,
    );
    await rememberFact(f.memory, { ...input, oldText: "old fact", content: "" }, context);
    expect(f.commit).toHaveBeenLastCalledWith(expect.objectContaining({ content: "" }), context);
  });
});
