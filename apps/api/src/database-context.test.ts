import { currentDbContext, runAsTenant } from "@rakazo/db";
import { describe, expect, it } from "vitest";
import { asTenant } from "./database-context.js";

const tenantSpace = () => {
  const context = currentDbContext();
  return context?.kind === "tenant" ? context.spaceId : undefined;
};

const actor = {
  userId: "fixture-user",
  spaceId: "fixture-space",
  email: "fixture@example.test",
  isDeploymentOwner: false,
};

describe("authenticated database stream context", () => {
  it("scopes the procedure and restores its caller", async () => {
    const result = await asTenant(actor, () => {
      expect(currentDbContext()).toMatchObject({ userId: actor.userId, spaceId: actor.spaceId });
      return { output: "value", marker: true };
    });
    expect(result).toEqual({ output: "value", marker: true });
    expect(currentDbContext()).toBeUndefined();
  });
  it("re-enters scope after each awaited generator step", async () => {
    const result = await asTenant(actor, () => ({
      output: (async function* () {
        yield currentDbContext();
        await Promise.resolve();
        yield currentDbContext();
      })(),
    }));
    await runAsTenant({ userId: "other", spaceId: "other" }, async () => {
      const values = [];
      for await (const value of result.output) values.push(value);
      expect(values).toEqual([
        { kind: "tenant", userId: actor.userId, spaceId: actor.spaceId },
        { kind: "tenant", userId: actor.userId, spaceId: actor.spaceId },
      ]);
      expect(tenantSpace()).toBe("other");
    });
  });
  it("supports an iterable whose iterator is a distinct object", async () => {
    const result = await asTenant(actor, () => ({
      output: {
        [Symbol.asyncIterator]() {
          return { next: async () => ({ done: true as const, value: tenantSpace() }) };
        },
      },
    }));
    const iterable = result.output as AsyncIterable<string>;
    expect(await iterable[Symbol.asyncIterator]().next()).toEqual({
      done: true,
      value: actor.spaceId,
    });
  });
  it("scopes cancellation and generator error cleanup", async () => {
    const seen: unknown[] = [];
    const result = await asTenant(actor, () => ({
      output: (async function* () {
        try {
          yield "ready";
        } finally {
          seen.push(tenantSpace());
        }
      })(),
    }));
    await result.output.next();
    await expect(result.output.throw(new Error("fixture failure"))).rejects.toThrow(
      "fixture failure",
    );
    expect(seen).toEqual([actor.spaceId]);
    expect(currentDbContext()).toBeUndefined();
  });
});
