import { describe, expect, it } from "vitest";
import { runGeneratorAsTenant } from "./account/account-export.js";
import { currentDbContext, runAsTenant } from "./database/row-security.js";

describe("lazy account export context", () => {
  it("runs each pull and cancellation under the exporting Space and restores its consumer", async () => {
    const consumer = { spaceId: "consumer", userId: "viewer" };
    const exporting = { spaceId: "exporting", userId: "viewer" };
    const seen: unknown[] = [];
    async function* records() {
      try {
        seen.push(currentDbContext());
        yield "one";
        seen.push(currentDbContext());
        yield "two";
      } finally {
        seen.push(currentDbContext());
      }
    }
    const stream = runGeneratorAsTenant(exporting, records());
    await runAsTenant(consumer, async () => {
      expect((await stream.next()).value).toBe("one");
      expect(currentDbContext()).toEqual({ kind: "tenant", ...consumer });
      expect((await stream.next()).value).toBe("two");
      await stream.return(undefined);
      expect(currentDbContext()).toEqual({ kind: "tenant", ...consumer });
    });
    expect(seen).toEqual(Array(3).fill({ kind: "tenant", ...exporting }));
  });
  it("stops before the next pull after authorization is revoked and still closes the generator", async () => {
    let allowed = true,
      closed = false,
      pulls = 0;
    async function* records() {
      try {
        pulls++;
        yield 1;
        pulls++;
        yield 2;
      } finally {
        closed = true;
      }
    }
    const stream = runGeneratorAsTenant(
      { spaceId: "space", userId: "viewer" },
      records(),
      async () => {
        if (!allowed) throw new Error("revoked");
      },
    );
    await stream.next();
    allowed = false;
    await expect(stream.next()).rejects.toThrow("revoked");
    expect(pulls).toBe(1);
    expect(closed).toBe(true);
    expect(currentDbContext()).toBeUndefined();
  });
});
