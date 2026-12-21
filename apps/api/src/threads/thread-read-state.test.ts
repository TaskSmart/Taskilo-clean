import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { setThreadSnoozeFor } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { setThreadSnooze } from "./thread-read-state.js";
import type { ThreadTarget } from "./thread-target.js";

vi.mock("@rakazo/db", () => ({ setThreadSnoozeFor: vi.fn() }));
const prisma = {} as PrismaClient;
const actor = { spaceId: "space", userId: "reader" } as Actor;
const target = { threadId: "thread" } as ThreadTarget;
const now = Date.parse("2026-11-15T12:00:00Z");

describe("personal chat snooze", () => {
  it.each(["invalid", "2026-11-15T12:00:00Z", "2026-11-14T12:00:00Z", "2027-11-17T12:00:00Z"])(
    "rejects invalid or out-of-range wake time %s",
    async (until) => {
      vi.mocked(setThreadSnoozeFor).mockClear();
      await expect(setThreadSnooze(prisma, actor, target, until, now)).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(setThreadSnoozeFor).not.toHaveBeenCalled();
    },
  );
  it.each([null, "2026-11-15T13:00:00Z", "2027-11-16T12:00:00Z"])(
    "saves only the actor's chat wake time %s",
    async (until) => {
      vi.mocked(setThreadSnoozeFor).mockClear();
      await setThreadSnooze(prisma, actor, target, until, now);
      expect(setThreadSnoozeFor).toHaveBeenCalledWith(
        prisma,
        { threadId: "thread", spaceId: "space", userId: "reader" },
        until === null ? null : new Date(until),
      );
    },
  );
});
