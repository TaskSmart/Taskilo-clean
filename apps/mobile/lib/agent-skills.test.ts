import type { AgentSkill } from "@rakazo/contracts";
import { DEFAULT_AGENT_SKILL_TEMPLATE } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  owner: "server-a/session-a/space-a/1",
  rpc: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("./api/api", () => ({ rpc: state.rpc, captureApiRequestContext: state.capture }));
vi.mock("./api-request-owner", () => ({ mobileRequestOwner: () => state.owner }));
vi.mock("./i18n/i18n", () => ({ t: (value: string) => value }));

import { AgentSkillsController } from "./agent-skills";

const skill: AgentSkill = {
  id: "skill-a",
  name: "guide",
  description: "A recipe",
  content: "# Instructions",
  source: "user",
  readOnly: false,
  createdAt: "",
  updatedAt: "",
};
const context = {
  apiBase: "https://api.example.test",
  headers: { "x-rakazo-space-id": "space-a", authorization: "Bearer synthetic" },
};

async function flush() {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}
let controller: AgentSkillsController;
beforeEach(() => {
  state.owner = "server-a/session-a/space-a/1";
  state.capture.mockReset().mockResolvedValue(context);
  state.rpc
    .mockReset()
    .mockImplementation(async (procedure: string) =>
      procedure === "agentSkills/list"
        ? [skill]
        : procedure === "agentSkills/remove"
          ? { ok: true }
          : skill,
    );
  controller = new AgentSkillsController();
});
afterEach(() => controller.dispose());

it("binds every read and write to one captured owner and request context", async () => {
  await controller.load();
  await controller.open(skill.id);
  controller.setDraft("# Updated");
  await controller.save();
  expect(state.capture).toHaveBeenCalledOnce();
  expect(state.rpc.mock.calls.map(([procedure]) => procedure)).toEqual([
    "agentSkills/list",
    "agentSkills/get",
    "agentSkills/update",
    "agentSkills/list",
  ]);
  for (const [, , options] of state.rpc.mock.calls)
    expect(options).toMatchObject({
      requestContext: context,
      signal: expect.any(AbortSignal),
      skipSpaceAuthRecovery: true,
    });
  expect(controller.getSnapshot().selected).toBeNull();
  expect(controller.getSnapshot().pending).toBe(false);
});
it("shares the default template and serializes repeated save calls", async () => {
  await controller.load();
  controller.create();
  expect(controller.getSnapshot().draft).toBe(DEFAULT_AGENT_SKILL_TEMPLATE);
  const pending = deferred<AgentSkill>();
  state.rpc.mockImplementation((procedure: string) =>
    procedure === "agentSkills/create" ? pending.promise : Promise.resolve([skill]),
  );
  const first = controller.save();
  await controller.save();
  await flush();
  expect(
    state.rpc.mock.calls.filter(([procedure]) => procedure === "agentSkills/create"),
  ).toHaveLength(1);
  pending.resolve(skill);
  await first;
  expect(controller.getSnapshot().creating).toBe(false);
  expect(controller.getSnapshot().draft).toBe("");
});
it.each(["builtin", "plugin"] as const)(
  "keeps %s instructions literal and read-only",
  async (source) => {
    state.rpc.mockResolvedValue({
      ...skill,
      source,
      readOnly: true,
      content: "<script>literal</script>",
    });
    await controller.open(skill.id);
    controller.setDraft("Changed");
    await controller.save();
    await controller.remove(skill.id);
    expect(controller.getSnapshot().draft).toBe("<script>literal</script>");
    expect(state.rpc.mock.calls.map(([procedure]) => procedure)).toEqual(["agentSkills/get"]);
  },
);
it("ignores a slow selection after a new draft", async () => {
  const pending = deferred<AgentSkill>();
  state.rpc.mockReturnValue(pending.promise);
  const opening = controller.open(skill.id);
  await flush();
  controller.create();
  pending.resolve(skill);
  await opening;
  expect(controller.getSnapshot()).toMatchObject({
    creating: true,
    selected: null,
    draft: DEFAULT_AGENT_SKILL_TEMPLATE,
    opening: false,
  });
});
it("keeps the latest selected skill when reads finish out of order", async () => {
  const old = deferred<AgentSkill>();
  state.rpc
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ ...skill, id: "skill-b", content: "Newer" });
  const opening = controller.open(skill.id);
  await flush();
  await controller.open("skill-b");
  old.resolve(skill);
  await opening;
  expect(controller.getSnapshot().selected?.id).toBe("skill-b");
  expect(controller.getSnapshot().draft).toBe("Newer");
});
it.each(["server", "session", "Space"])(
  "refuses queued reads and writes after the %s owner changes",
  async () => {
    const pending = deferred<typeof context>();
    state.capture.mockReturnValue(pending.promise);
    controller.create();
    const saving = controller.save();
    await flush();
    state.owner = "server-b/session-b/space-b/2";
    pending.resolve(context);
    await saving;
    expect(state.rpc).not.toHaveBeenCalled();
    await controller.load();
    await controller.remove(skill.id);
    expect(state.rpc).not.toHaveBeenCalled();
  },
);
it("aborts on blur and never publishes a late private response", async () => {
  const pending = deferred<AgentSkill[]>();
  state.rpc.mockReturnValue(pending.promise);
  const listener = vi.fn();
  controller.subscribe(listener);
  const loading = controller.load();
  await flush();
  const signal = state.rpc.mock.calls[0]![2].signal as AbortSignal;
  controller.dispose();
  listener.mockClear();
  pending.resolve([skill]);
  await loading;
  expect(signal.aborted).toBe(true);
  expect(listener).not.toHaveBeenCalled();
  expect(controller.getSnapshot().skills).toEqual([]);
});
it("keeps a draft during a foreground list refresh", async () => {
  controller.create();
  controller.setDraft("My draft");
  await controller.load();
  expect(controller.getSnapshot().draft).toBe("My draft");
  expect(controller.getSnapshot().creating).toBe(true);
});
it("requires reload after a committed save whose list refresh fails", async () => {
  await controller.load();
  controller.create();
  state.rpc.mockResolvedValueOnce(skill).mockRejectedValueOnce(new Error("Unavailable"));
  await controller.save();
  expect(controller.getSnapshot()).toMatchObject({
    creating: false,
    draft: "",
    reload: true,
    pending: false,
  });
  await controller.save();
  expect(
    state.rpc.mock.calls.filter(([procedure]) => procedure === "agentSkills/create"),
  ).toHaveLength(1);
  state.rpc.mockResolvedValue([skill]);
  await controller.load();
  expect(controller.getSnapshot().reload).toBe(false);
});
it("never deletes a different skill from a stale confirmation", async () => {
  await controller.open(skill.id);
  await controller.remove("skill-previous");
  expect(state.rpc).toHaveBeenCalledTimes(1);
  await controller.remove(skill.id);
  expect(state.rpc.mock.calls.map(([procedure]) => procedure)).toEqual([
    "agentSkills/get",
    "agentSkills/remove",
    "agentSkills/list",
  ]);
});
it("recovers failed context capture without using a partially captured session", async () => {
  state.capture.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue(context);
  await controller.load();
  expect(state.rpc).not.toHaveBeenCalled();
  await controller.load();
  expect(state.capture).toHaveBeenCalledTimes(2);
  expect(controller.getSnapshot().reload).toBe(false);
});
it("refuses empty or oversized drafts", async () => {
  controller.create();
  controller.setDraft(" ");
  await controller.save();
  controller.setDraft("x".repeat(100_001));
  await controller.save();
  expect(state.rpc).not.toHaveBeenCalled();
});
