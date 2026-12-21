import { ONCE_ROUTINE_CRON } from "@rakazo/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAgentTools } from "./tools/builtin.tool-definition.js";
import {
  filterBuiltinToolsForRun,
  resolveScheduleTiming,
  SCHEDULE_TOOL_NAMES,
  updateScheduleFromTool,
} from "./tools/schedule-tools.js";

const input = {
  spaceId: "space-1",
  botId: "bot-1",
  userId: "user-1",
  threadId: "thread-1",
  routineId: "routine-1",
  schedule: {},
};
function fixture(overrides: Record<string, unknown> = {}) {
  const row = {
    id: "routine-1",
    spaceId: input.spaceId,
    botId: input.botId,
    userId: input.userId,
    threadId: input.threadId,
    name: "Morning",
    eventFilters: {},
    emailSenders: null,
    watch: null,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    prompt: "Check releases",
    crons: ["0 9 * * *"],
    timezone: "UTC",
    active: true,
    nextRunAt: new Date("2030-02-03T09:00:00Z"),
    ...overrides,
  };
  const findFirst = vi.fn(async () => row);
  const updateMany = vi.fn(async (_args: { data: Record<string, unknown> }) => ({ count: 1 }));
  const enqueue = vi.fn(async () => undefined);
  const cancel = vi.fn(async () => undefined);
  const append = vi.fn(async () => undefined);
  const deps = {
    prisma: { routine: { findFirst, updateMany } },
    jobs: { enqueue, cancel },
    events: { append },
  } as unknown as Parameters<typeof updateScheduleFromTool>[0];
  return { row, findFirst, updateMany, enqueue, cancel, append, deps };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-02-01T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());
describe("deferred repeat timing", () => {
  it("includes an exact first occurrence, interpreted in the specified timezone", () => {
    const result = resolveScheduleTiming(
      { cron: "0 9 * * *", startAt: "2030-02-03T09:00" },
      "America/New_York",
    );
    expect(result).toMatchObject({
      ok: true,
      nextRunAt: new Date("2030-02-03T14:00:00Z"),
      oneShot: false,
    });
  });
  it("starts an interval at its first cron occurrence after the boundary", () => {
    expect(
      resolveScheduleTiming({ every: 15, unit: "minutes", startAt: "2030-02-03T09:01Z" }),
    ).toMatchObject({ ok: true, nextRunAt: new Date("2030-02-03T09:15:00Z") });
  });
  it.each(["2030-02-30", "not a date", "2030-01-01"])(
    "rejects invalid or past boundaries %s",
    (startAt) => {
      expect(resolveScheduleTiming({ cron: "0 9 * * *", startAt }).ok).toBe(false);
    },
  );
  it("does not allow startAt to silently modify a one-shot schedule", () => {
    expect(resolveScheduleTiming({ delayMinutes: 20, startAt: "2030-02-03" })).toMatchObject({
      ok: false,
      error: "startAt is only for repeating schedules.",
    });
  });
  it("interprets offset-free one-shot times in the account timezone", () => {
    expect(resolveScheduleTiming({ runAt: "2030-02-03T09:00" }, "Asia/Tokyo")).toMatchObject({
      ok: true,
      nextRunAt: new Date("2030-02-03T00:00:00Z"),
    });
  });
  it("exposes startAt only on repeating creation branches", () => {
    const schema = builtinAgentTools.find((tool) => tool.name === "schedule_create")!
      .inputSchema as { oneOf: { properties: Record<string, unknown> }[] };
    const timed = schema.oneOf.filter((branch) => !("watch" in branch.properties));
    expect(
      timed
        .slice(0, 2)
        .every((branch) => (branch.properties.startAt as { type?: string }).type === "string"),
    ).toBe(true);
    expect(timed.slice(2).every((branch) => "anyOf" in (branch.properties.startAt as object))).toBe(
      true,
    );
  });
});
describe("owned schedule updates", () => {
  it("limits reads to the group and pins the verified owner on write", async () => {
    const f = fixture();
    expect(
      await updateScheduleFromTool(f.deps, {
        ...input,
        scopeThreadId: "group-thread",
        name: "Evening",
      }),
    ).toMatchObject({ ok: true, name: "Evening" });
    const scope = {
      id: input.routineId,
      spaceId: input.spaceId,
      botId: input.botId,
      handler: null,
      threadId: "group-thread",
      bot: { archivedAt: null },
    };
    expect(f.findFirst).toHaveBeenCalledWith({ where: scope });
    expect(f.updateMany).toHaveBeenCalledWith({
      where: { ...scope, userId: input.userId },
      data: { name: "Evening" },
    });
    expect(f.enqueue).not.toHaveBeenCalled();
  });
  it("does not write or report a stale next run on a metadata edit", async () => {
    const f = fixture();
    f.updateMany.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
      Object.assign(f.row, { nextRunAt: new Date("2030-02-04T09:00Z") }, data);
      return { count: 1 };
    });
    const result = await updateScheduleFromTool(f.deps, { ...input, prompt: "New steps" });
    expect(result).toMatchObject({
      ok: true,
      changes: { prompt: { before: "Check releases", after: "New steps" } },
    });
    expect(result).not.toHaveProperty("nextRun");
    expect(result).not.toHaveProperty("nextRunAt");
    expect(f.row.nextRunAt).toEqual(new Date("2030-02-04T09:00Z"));
  });
  it("fences retiming against worker advances and concurrent timezone changes", async () => {
    const f = fixture();
    f.updateMany.mockResolvedValue({ count: 0 });
    expect(
      await updateScheduleFromTool(f.deps, { ...input, schedule: { cron: "0 10 * * *" } }),
    ).toMatchObject({ error: expect.stringContaining("changed while saving") });
    expect(f.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          active: true,
          nextRunAt: f.row.nextRunAt,
          crons: { equals: ["0 9 * * *"] },
          timezone: "UTC",
        }),
      }),
    );
    expect(f.enqueue).not.toHaveBeenCalled();
    expect(f.append).not.toHaveBeenCalled();
  });
  it("preserves the deferred local start when changing timezone", async () => {
    const f = fixture();
    expect(
      await updateScheduleFromTool(f.deps, { ...input, timezone: "America/New_York" }),
    ).toMatchObject({
      ok: true,
      nextRunAt: "2030-02-03T14:00:00.000Z",
      timezone: "America/New_York",
    });
    expect(f.enqueue).toHaveBeenCalledOnce();
  });
  it("pauses without cancelling a concurrently resumed wakeup", async () => {
    const f = fixture();
    expect(await updateScheduleFromTool(f.deps, { ...input, active: false })).toMatchObject({
      ok: true,
      active: false,
      nextRunAt: null,
    });
    expect(f.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { crons: f.row.crons, timezone: "UTC", active: false, nextRunAt: null },
      }),
    );
    expect(f.cancel).not.toHaveBeenCalled();
  });
  it("resumes a paused repeat from now", async () => {
    const f = fixture({ active: false, nextRunAt: null });
    expect(await updateScheduleFromTool(f.deps, { ...input, active: true })).toMatchObject({
      ok: true,
      active: true,
      nextRunAt: "2030-02-02T09:00:00.000Z",
    });
  });
  it("requires a new time to resume an expired one-shot", async () => {
    const f = fixture({ active: false, crons: [ONCE_ROUTINE_CRON], nextRunAt: null });
    expect(await updateScheduleFromTool(f.deps, { ...input, active: true })).toMatchObject({
      error: expect.stringContaining("new runAt"),
    });
    expect(
      await updateScheduleFromTool(f.deps, {
        ...input,
        active: true,
        schedule: { delayMinutes: 5 },
      }),
    ).toMatchObject({ ok: true, oneShot: true, nextRunAt: "2030-02-01T12:05:00.000Z" });
  });
  it("reports durable save and repair pending if queue delivery fails", async () => {
    const f = fixture();
    f.enqueue.mockRejectedValue(new Error("queue offline"));
    expect(
      await updateScheduleFromTool(f.deps, { ...input, schedule: { cron: "0 10 * * *" } }),
    ).toMatchObject({ ok: true, schedulingPending: true });
    expect(f.updateMany).toHaveBeenCalledOnce();
  });
  it("keeps the edit if the thread signal fails", async () => {
    const f = fixture();
    f.append.mockRejectedValue(new Error("event offline"));
    expect(await updateScheduleFromTool(f.deps, { ...input, name: "Renamed" })).toMatchObject({
      ok: true,
    });
  });
  it("does not expose another owner's routine", async () => {
    const f = fixture();
    f.findFirst.mockResolvedValue(null as never);
    expect(await updateScheduleFromTool(f.deps, { ...input, name: "Renamed" })).toEqual({
      error: "Schedule not found.",
    });
    expect(f.updateMany).not.toHaveBeenCalled();
  });
  it.each([
    { name: " " },
    { prompt: "" },
    { timezone: "Not/AZone" },
    {},
    { schedule: { cron: "0 9 * * *", delayMinutes: 1 } },
    { timezone: "America/New_York", schedule: { runAt: "yesterday" } },
  ])("rejects invalid or empty edits %j", async (patch) => {
    const f = fixture();
    expect(await updateScheduleFromTool(f.deps, { ...input, ...patch })).toHaveProperty("error");
    expect(f.updateMany).not.toHaveBeenCalled();
  });
  it("refuses implicit retiming of multiple crons or one-shot routines", async () => {
    for (const crons of [["0 9 * * *", "0 17 * * *"], [ONCE_ROUTINE_CRON]]) {
      const f = fixture({ crons });
      expect(
        await updateScheduleFromTool(f.deps, { ...input, timezone: "America/New_York" }),
      ).toHaveProperty("error");
    }
  });
  it("offers updates in chats but suppresses mutations of schedules from routine runs", () => {
    expect(SCHEDULE_TOOL_NAMES.has("schedule_update")).toBe(true);
    const tools = builtinAgentTools.filter((tool) => SCHEDULE_TOOL_NAMES.has(tool.name));
    expect(tools.map((tool) => tool.name)).toContain("schedule_update");
    expect(filterBuiltinToolsForRun(tools, "routine").map((tool) => tool.name)).toEqual([
      "schedule_events",
      "schedule_list",
      "schedule_cancel",
    ]);
  });
});
