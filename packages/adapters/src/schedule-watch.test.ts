import type { JobPublisher } from "@rakazo/adapter-kit";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { createScheduleFromTool, updateScheduleFromTool } from "./tools/schedule-tools.js";

const input = {
  spaceId: "space",
  userId: "user",
  botId: "bot",
  threadId: "thread",
  name: "Changes",
  prompt: "Summarize",
  timezone: "UTC",
  schedule: { watch: { kind: "http", url: "https://example.com/status" } },
};
function fixture() {
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: "routine",
    ...data,
  }));
  const update = vi.fn(async () => undefined);
  const findFirst = vi.fn(async () => ({ id: "bot", computer: { scope: "team" } }));
  const enqueue = vi.fn(async () => undefined);
  const deps = {
    prisma: {
      bot: { findFirst },
      routine: { create, update, findMany: async () => [] },
    } as unknown as PrismaClient,
    jobs: { enqueue } as unknown as JobPublisher,
    events: { append: vi.fn(async () => undefined) } as unknown as ThreadEvents,
  };
  return { deps, create, update, findFirst, enqueue };
}
describe("watch schedule tools", () => {
  it("creates a normalized watch with no cron and an initial check", async () => {
    const f = fixture();
    const before = Date.now();
    expect(await createScheduleFromTool(f.deps, input)).toMatchObject({
      ok: true,
      watch: { kind: "http", everyMinutes: 15, loud: false },
    });
    const data = f.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      spaceId: "space",
      userId: "user",
      botId: "bot",
      threadId: "thread",
      active: true,
      crons: [],
    });
    expect((data.nextRunAt as Date).getTime()).toBeGreaterThanOrEqual(before + 2_000);
    expect(f.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "bot", spaceId: "space", archivedAt: null } }),
    );
    expect(f.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ name: "routine.wakeup", availableAt: data.nextRunAt }),
    );
  });

  it.each([
    { watch: { kind: "files", paths: ["inbox"] }, every: 5, unit: "minutes" },
    { watch: { kind: "http", url: "http://example.com/status" } },
    { watch: { kind: "tool", tool: "read_changes", everyMinutes: 1 } },
    { watch: "not JSON" },
  ])("rejects invalid or mixed timing before inserting: %j", async (schedule) => {
    const f = fixture();
    expect(await createScheduleFromTool(f.deps, { ...input, schedule })).toHaveProperty("error");
    expect(f.create).not.toHaveBeenCalled();
    expect(f.enqueue).not.toHaveBeenCalled();
  });

  it("refuses an escaped team folder before inserting", async () => {
    const f = fixture();
    expect(
      await createScheduleFromTool(f.deps, {
        ...input,
        schedule: { watch: { kind: "files", paths: ["../../other-bot"] } },
      }),
    ).toMatchObject({ error: expect.stringContaining("bot's folder") });
    expect(f.create).not.toHaveBeenCalled();
  });

  it("pauses a saved watch when its first wake cannot be queued", async () => {
    const f = fixture();
    f.enqueue.mockRejectedValue(new Error("offline queue"));
    expect(await createScheduleFromTool(f.deps, input)).toHaveProperty("error");
    expect(f.update).toHaveBeenCalledWith({
      where: { id: "routine" },
      data: { active: false, nextRunAt: null },
    });
  });

  it("refuses to retime a watch into a cron through schedule_update", async () => {
    const updateMany = vi.fn();
    const deps = {
      prisma: {
        routine: {
          findFirst: async () => ({
            watch: input.schedule.watch,
            crons: [],
            timezone: "UTC",
            active: true,
          }),
          updateMany,
        },
      },
    };
    expect(
      await updateScheduleFromTool(deps as never, {
        ...input,
        routineId: "routine",
        schedule: { every: 5, unit: "minutes" },
      }),
    ).toHaveProperty("error");
    expect(updateMany).not.toHaveBeenCalled();
  });
});
