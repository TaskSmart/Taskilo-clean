import { deferred } from "@rakazo/core/test-async";
import { describe, expect, it } from "vitest";
import { coachSerialWrites } from "./serial-writes";

describe("coachSerialWrites", () => {
  it("finishes a keep whose refresh reads through the same queue", async () => {
    const written: string[] = [];
    const reads: string[] = [];
    const queue: ReturnType<typeof coachSerialWrites<string>> = coachSerialWrites<string>(
      async (value) => {
        written.push(value);
      },
      () => queue.serialize(async () => reads.push(written.at(-1) ?? "")),
    );
    await queue.keep("QA offline Android");
    expect(written).toEqual(["QA offline Android"]);
    expect(reads).toEqual(["QA offline Android"]);
  });

  it("writes only the newest of the changes made while a write runs", async () => {
    const started = deferred();
    const gate = deferred();
    const written: string[] = [];
    const queue = coachSerialWrites<string>(
      async (value) => {
        if (!written.length) {
          started.resolve();
          await gate.promise;
        }
        written.push(value);
      },
      async () => undefined,
    );
    const first = queue.keep("Q");
    await started.promise;
    const typed = ["QA", "QA o", "QA offline"].map((value) => queue.keep(value));
    gate.resolve();
    await Promise.all([first, ...typed]);
    expect(written).toEqual(["Q", "QA offline"]);
  });
});
