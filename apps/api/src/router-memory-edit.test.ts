import { onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { MemoryRevisionConflictError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "./router.js";
import { createRouter } from "./router.js";
import { handleRpcError } from "./rpc-errors.js";

function setup() {
  const doc = {
    id: "note",
    scope: "user",
    botId: null,
    path: "facts.md",
    content: "before",
    revision: 3,
  };
  const findFirst = vi.fn().mockResolvedValue(doc);
  const commit = vi.fn().mockResolvedValue({ ...doc, content: "after", revision: 4 });
  const remove = vi.fn().mockResolvedValue({ removed: true });
  const handler = new RPCHandler(
    createRouter({
      prisma: { memoryDocument: { findFirst } },
      memory: { commit, remove },
      env: {},
    } as unknown as RouterDeps),
    {
      clientInterceptors: [
        onError((error, { path, signal }) => handleRpcError(error, path, signal)),
      ],
    },
  );
  async function call(input: unknown, procedure = "update") {
    const result = (
      await handler.handle(
        new Request(`http://127.0.0.1/rpc/memory/${procedure}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ json: input }),
        }),
        {
          prefix: "/rpc",
          context: {
            actor: {
              userId: "user-1",
              spaceId: "space-1",
              email: "user@example.test",
              isDeploymentOwner: false,
            },
          },
        },
      )
    ).response;
    if (!result) throw new Error("RPC route did not match");
    return result;
  }
  return { call, commit, remove, findFirst };
}

describe("memory editing revisions", () => {
  it("passes the editor's revision and pins both reads and writes to its actor", async () => {
    const { call, commit, findFirst } = setup();
    expect((await call({ documentId: "note", content: "after", expectedRevision: 2 })).status).toBe(
      200,
    );
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: "note", userId: "user-1", spaceId: "space-1" },
    });
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 2, content: "after" }),
      expect.objectContaining({ userId: "user-1", spaceId: "space-1" }),
    );
  });
  it("uses the read revision for clients that omit it", async () => {
    const { call, commit } = setup();
    expect((await call({ documentId: "note", content: "" })).status).toBe(200);
    expect(commit).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 3, content: "" }),
      expect.anything(),
    );
  });
  it("reports a conflict without masking other storage failures", async () => {
    const { call, commit } = setup();
    commit.mockRejectedValueOnce(new MemoryRevisionConflictError());
    expect((await call({ documentId: "note", content: "after", expectedRevision: 2 })).status).toBe(
      409,
    );
    commit.mockRejectedValueOnce(new Error("storage failed"));
    expect((await call({ documentId: "note", content: "after", expectedRevision: 3 })).status).toBe(
      500,
    );
  });
  it("does not write an inaccessible note", async () => {
    const { call, commit, findFirst } = setup();
    findFirst.mockResolvedValueOnce(null);
    expect(
      (await call({ documentId: "other-note", content: "after", expectedRevision: 3 })).status,
    ).toBe(404);
    expect(commit).not.toHaveBeenCalled();
  });
});

it("removes only an accessible non-index note at the editor's revision", async () => {
  const { call, remove, findFirst } = setup();
  expect((await call({ documentId: "note", expectedRevision: 3 }, "remove")).status).toBe(200);
  expect(remove).toHaveBeenCalledWith(
    expect.objectContaining({ id: "note", path: "facts.md", expectedRevision: 3 }),
    expect.objectContaining({ userId: "user-1", spaceId: "space-1" }),
  );
  findFirst.mockResolvedValueOnce(null);
  expect((await call({ documentId: "other" }, "remove")).status).toBe(404);
  findFirst.mockResolvedValueOnce({
    id: "index",
    path: "MEMORY.md",
    scope: "user",
    botId: null,
    revision: 2,
  });
  expect((await call({ documentId: "index" }, "remove")).status).toBe(400);
  expect(remove).toHaveBeenCalledTimes(1);
});
it("returns a conflict when a note changes before deletion", async () => {
  const { call, remove } = setup();
  remove.mockRejectedValueOnce(new MemoryRevisionConflictError());
  expect((await call({ documentId: "note", expectedRevision: 2 }, "remove")).status).toBe(409);
});
