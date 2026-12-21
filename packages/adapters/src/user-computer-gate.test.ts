import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import {
  userComputerGate,
  userComputerRunHasUncertainResult,
} from "./computers/host/user-computer-consent.js";

function fixture() {
  const findFirst = vi.fn().mockResolvedValue(null);
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = { externalEffect: { findFirst, findMany } } as unknown as PrismaClient;
  const input = {
    prisma,
    pairedSince: new Date("2026-11-15T12:00:00Z"),
    spaceId: "space",
    userId: "owner",
    blocked: false,
    name: "user_computer_shell",
    args: {},
  };
  return { input, findFirst, findMany };
}
describe("mandatory paired-computer permission", () => {
  it("asks without an explicitly recorded Space choice", async () => {
    const f = fixture();
    expect(await userComputerGate(f.input)).toBe("ask");
    expect(f.findFirst).toHaveBeenCalledWith({
      where: {
        spaceId: "space",
        run: { userId: "owner" },
        userComputerAllowance: true,
        createdAt: { gt: f.input.pairedSince },
        status: { in: ["approved", "executing", "completed", "uncertain"] },
        kind: "user_computer_shell",
      },
      select: { id: true },
    });
  });
  it("accepts the durable choice returned by the scoped query", async () => {
    const f = fixture();
    f.findFirst.mockResolvedValue({ id: "permission" });
    expect(await userComputerGate(f.input)).toBe("allow");
  });
  it("always denies a block, even with an allowance", async () => {
    const f = fixture();
    f.findFirst.mockResolvedValue({ id: "permission" });
    expect(await userComputerGate({ ...f.input, blocked: true })).toBe("deny");
    expect(f.findFirst).not.toHaveBeenCalled();
  });
  it("asks when no pairing remains without reading old allowances", async () => {
    const f = fixture();
    expect(await userComputerGate({ ...f.input, pairedSince: null })).toBe("ask");
    expect(f.findFirst).not.toHaveBeenCalled();
  });
  it.each(["user_computer_observe", "user_computer_act"])(
    "matches %s only to the exact app, separate from shell",
    async (name) => {
      const f = fixture();
      await userComputerGate({ ...f.input, name, args: { app: "com.apple.Safari" } });
      expect(f.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            kind: { in: ["user_computer_observe", "user_computer_act"] },
          }),
        }),
      );
      expect(f.findFirst).not.toHaveBeenCalled();
    },
  );
  it("denies an invalid app or unrelated tool", async () => {
    const f = fixture();
    expect(
      await userComputerGate({ ...f.input, name: "user_computer_act", args: { app: "Safari" } }),
    ).toBe("deny");
    expect(await userComputerGate({ ...f.input, name: "shell" })).toBe("deny");
    expect(f.findFirst).not.toHaveBeenCalled();
  });
});

it("pages through decrypted requests to find an exact app allowance", async () => {
  const f = fixture();
  f.findMany
    .mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, i) => ({
        id: `effect-${i}`,
        request: { app: "com.apple.TextEdit" },
      })),
    )
    .mockResolvedValueOnce([{ id: "approved-app", request: { app: "com.apple.Safari" } }]);
  expect(
    await userComputerGate({
      ...f.input,
      name: "user_computer_act",
      args: { app: "com.apple.Safari" },
    }),
  ).toBe("allow");
  expect(f.findMany.mock.calls[1]![0]).toMatchObject({
    take: 200,
    cursor: { id: "effect-199" },
    skip: 1,
  });
  expect(f.findMany.mock.calls[0]![0].where).not.toHaveProperty("request");
});

it("does not grant access for malformed or different decrypted apps", async () => {
  const f = fixture();
  f.findMany.mockResolvedValue([
    { id: "other", request: { app: "com.apple.TextEdit" } },
    { id: "bad", request: null },
    { id: "array", request: ["com.apple.Safari"] },
  ]);
  expect(
    await userComputerGate({
      ...f.input,
      name: "user_computer_act",
      args: { app: "com.apple.Safari" },
    }),
  ).toBe("ask");
});

it.each(["executing", "uncertain"])(
  "blocks replay of %s effects before reading completed results",
  async () => {
    const f = fixture();
    f.findFirst.mockResolvedValue({ id: "unfinished" });
    expect(await userComputerRunHasUncertainResult(f.input.prisma, "run")).toBe(true);
    expect(f.findFirst.mock.calls[0]![0].where).toMatchObject({
      runId: "run",
      status: { in: ["executing", "uncertain"] },
    });
    expect(f.findMany).not.toHaveBeenCalled();
  },
);

it("pages through decrypted live results before allowing replay", async () => {
  const f = fixture();
  f.findMany
    .mockResolvedValueOnce(
      Array.from({ length: 200 }, (_, i) => ({ id: `effect-${i}`, result: { code: 0 } })),
    )
    .mockResolvedValueOnce([{ id: "unfinished", result: { running: true } }]);
  expect(await userComputerRunHasUncertainResult(f.input.prisma, "run")).toBe(true);
  expect(f.findMany.mock.calls[1]![0]).toMatchObject({
    take: 200,
    cursor: { id: "effect-199" },
    skip: 1,
  });
  expect(f.findMany.mock.calls[0]![0].where).not.toHaveProperty("result");
});

it("allows a new request when all earlier commands have terminal results", async () => {
  const f = fixture();
  f.findMany.mockResolvedValue([
    { id: "finished", result: { running: false, code: 0 } },
    { id: "empty", result: null },
  ]);
  expect(await userComputerRunHasUncertainResult(f.input.prisma, "run")).toBe(false);
});
