import type { Routine } from "@rakazo/contracts";

import {
  defaultCronPreset,
  draftFromRoutine,
  emptyRoutineDraft,
  ONCE_ROUTINE_CRON,
  routineCopy,
} from "@rakazo/core";

import { describe, expect, it } from "vitest";

import {
  routineDraftChanged,
  routineSaveRequest,
  routineScheduleLocked,
  routineWithDraftTriggers,
} from "./routine-draft";

const routine: Routine = {
  id: "routine-1",
  botId: "bot-1",
  name: "Inbox",
  prompt: "Summarize my inbox.\n",
  crons: ["0 9 * * 1-5"],
  timezone: "Europe/Berlin",
  active: true,
  notify: true,
  inChat: false,
  webhookEnabled: false,
  builtIn: false,
  githubEnabled: false,
  messageProvider: null,
  emailSenders: null,
  eventFilters: {},
  modelProvider: null,
  modelId: null,
  thinkingLevel: null,
  watch: null,
  watchState: null,
  lastRunAt: null,
  nextRunAt: null,
  endsAt: null,
  createdAt: "2026-11-01T00:00:00.000Z",
};

describe("native routine drafts", () => {
  it("only writes the edited fields, preserving models, triggers and concurrent pauses", () => {
    const draft = { ...draftFromRoutine(routine), name: "Evening" };
    expect(routineSaveRequest(draft, routine, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", name: "Evening" },
    });
  });
  it("does not rewrite cron spelling when merely opened", () => {
    const saved = { ...routine, crons: ["0 09 * * *"] };
    expect(routineSaveRequest(draftFromRoutine(saved), saved, "bot-1", "UTC")).toEqual({
      unchanged: true,
    });
    expect(routineDraftChanged(draftFromRoutine(saved), saved)).toBe(false);
  });
  it("keeps web-only triggers when schedules are removed", () => {
    expect(
      routineSaveRequest(
        { ...draftFromRoutine(routine), schedules: [] },
        { ...routine, webhookEnabled: true },
        "bot-1",
        "UTC",
      ),
    ).toEqual({ update: { routineId: "routine-1", crons: [] } });
    expect(
      routineSaveRequest(
        { ...draftFromRoutine(routine), schedules: [] },
        { ...routine, webhookEnabled: false },
        "bot-1",
        "UTC",
      ),
    ).toEqual({ error: "trigger" });
  });
  it("locks a one-shot schedule while allowing its instructions to change", () => {
    const once = { ...routine, crons: [ONCE_ROUTINE_CRON] };
    expect(routineScheduleLocked(once)).toBe(true);
    expect(
      routineSaveRequest(
        { ...draftFromRoutine(once), schedules: [defaultCronPreset()], prompt: "New steps" },
        once,
        "bot-1",
        "UTC",
      ),
    ).toEqual({ update: { routineId: once.id, prompt: "New steps" } });
  });
  it("preserves watches and their baseline while editing instructions or pausing", () => {
    const watched = {
      ...routine,
      crons: [],
      webhookEnabled: false,
      watch: {
        kind: "http" as const,
        url: "https://example.com/status",
        everyMinutes: 15,
        loud: false,
      },
    };
    expect(routineScheduleLocked(watched)).toBe(true);
    expect(
      routineSaveRequest(
        {
          ...draftFromRoutine(watched),
          prompt: "New watch steps",
          schedules: [defaultCronPreset()],
        },
        watched,
        "bot",
        "UTC",
      ),
    ).toEqual({ update: { routineId: watched.id, prompt: "New watch steps" } });
    expect(
      routineSaveRequest({ ...draftFromRoutine(watched), active: false }, watched, "bot", "UTC"),
    ).toEqual({ update: { routineId: watched.id, active: false } });
  });
  it("creates on the selected account timezone without copying a model pin", () => {
    const draft = {
      ...emptyRoutineDraft(),
      name: " Morning ",
      prompt: " Check releases ",
      schedules: [defaultCronPreset()],
    };
    expect(routineSaveRequest(draft, null, "bot-1", "Asia/Tokyo")).toEqual({
      create: {
        botId: "bot-1",
        name: "Morning",
        prompt: "Check releases",
        crons: ["0 9 * * *"],
        active: true,
        timezone: "Asia/Tokyo",
        notify: true,
      },
    });
  });
  it("requires meaningful fields and at least one trigger", () => {
    const draft = emptyRoutineDraft();
    expect(routineSaveRequest(draft, null, "bot", "UTC")).toEqual({ error: "name" });
    draft.name = "Name";
    expect(routineSaveRequest(draft, null, "bot", "UTC")).toEqual({ error: "prompt" });
    draft.prompt = "Steps";
    expect(routineSaveRequest(draft, null, "bot", "UTC")).toEqual({ error: "trigger" });
    expect(routineDraftChanged(emptyRoutineDraft(), null)).toBe(false);
  });
  it("removes only explicitly selected saved triggers", () => {
    const saved = {
      ...routine,
      webhookEnabled: true,
      githubEnabled: true,
      messageProvider: "slack",
    };
    const draft = {
      ...draftFromRoutine(saved),
      webhookEnabled: false as const,
      messageProvider: null,
    };
    expect(routineSaveRequest(draft, saved, "bot", "UTC")).toEqual({
      update: { routineId: saved.id, webhookEnabled: false, messageProvider: null },
    });
    expect(routineWithDraftTriggers(saved, draft)).toMatchObject({
      webhookEnabled: false,
      githubEnabled: true,
      messageProvider: null,
    });
    expect(saved).toMatchObject({
      webhookEnabled: true,
      githubEnabled: true,
      messageProvider: "slack",
    });
    expect(routineDraftChanged(draft, saved)).toBe(true);
  });
  it("requires a replacement before removing the last trigger", () => {
    const saved = { ...routine, webhookEnabled: true, crons: [] };
    const draft = { ...draftFromRoutine(saved), webhookEnabled: false as const };
    expect(routineDraftChanged(draft, saved)).toBe(true);
    expect(routineSaveRequest(draft, saved, "bot", "UTC")).toEqual({ error: "trigger" });
    expect(
      routineSaveRequest({ ...draft, schedules: [defaultCronPreset()] }, saved, "bot", "UTC"),
    ).toEqual({
      update: { routineId: saved.id, webhookEnabled: false, crons: ["0 9 * * *"] },
    });
  });
  it("unlocks schedules only after explicitly removing a saved watch", () => {
    const saved = {
      ...routine,
      crons: [],
      webhookEnabled: false,
      watch: {
        kind: "http" as const,
        url: "https://example.com/status",
        everyMinutes: 15,
        loud: false,
      },
    };
    const draft = { ...draftFromRoutine(saved), watch: null };
    expect(routineScheduleLocked(saved)).toBe(true);
    expect(routineScheduleLocked(routineWithDraftTriggers(saved, draft))).toBe(false);
    expect(routineSaveRequest(draft, saved, "bot", "UTC")).toEqual({ error: "trigger" });
    expect(
      routineSaveRequest({ ...draft, schedules: [defaultCronPreset()] }, saved, "bot", "UTC"),
    ).toEqual({
      update: { routineId: saved.id, crons: ["0 9 * * *"], watch: null },
    });
    expect(saved.watch.url).toBe("https://example.com/status");
  });
  it("does not send duplicate removals or unlock one-shot schedules", () => {
    const saved = {
      ...routine,
      crons: [ONCE_ROUTINE_CRON],
      webhookEnabled: false,
      githubEnabled: true,
    };
    const draft = {
      ...draftFromRoutine(saved),
      webhookEnabled: false as const,
      githubEnabled: false as const,
      messageProvider: null,
      watch: null,
      schedules: [defaultCronPreset()],
    };
    expect(routineScheduleLocked(routineWithDraftTriggers(saved, draft))).toBe(true);
    expect(routineSaveRequest(draft, saved, "bot", "UTC")).toEqual({
      update: { routineId: saved.id, githubEnabled: false },
    });
  });
});

describe("routineSaveRequest", () => {
  it("clears the end when an email trigger is added, which takes no end", () => {
    const ending = { ...routine, endsAt: "2031-11-30T17:00:00.000Z" };
    const draft = draftFromRoutine(ending);
    expect(routineSaveRequest({ ...draft, emailSenders: "owner" }, ending, "bot-1", "UTC")).toEqual(
      { update: { routineId: ending.id, emailSenders: "owner", endsAt: null } },
    );
  });
  it("sends an end only when its day changes, and on a new routine as that day ends", () => {
    const ending = { ...routine, endsAt: "2031-11-30T17:00:00.000Z" };
    const draft = draftFromRoutine(ending);
    expect(routineSaveRequest({ ...draft, name: "Mail" }, ending, "bot-1", "UTC")).toEqual({
      update: { routineId: ending.id, name: "Mail" },
    });
    expect(routineSaveRequest({ ...draft, endsOn: "" }, ending, "bot-1", "UTC")).toEqual({
      update: { routineId: ending.id, endsAt: null },
    });
    const created = routineSaveRequest(
      { ...draftFromRoutine(routine), endsOn: "2031-12-24" },
      null,
      "bot-1",
      "Europe/Berlin",
    );
    expect("create" in created && created.create.endsAt).toBe("2031-12-24T22:59:59.999Z");
  });
  it("sends Use my computer only when the owner flips it, and never to a copy", () => {
    const own = { ...routine, useComputer: false };
    const draft = draftFromRoutine(own);
    expect(routineSaveRequest({ ...draft, name: "Mail" }, own, "bot-1", "UTC")).toEqual({
      update: { routineId: own.id, name: "Mail" },
    });
    // Turning it on approves the prompt shown, so it goes with it.
    expect(routineSaveRequest({ ...draft, useComputer: true }, own, "bot-1", "UTC")).toEqual({
      update: { routineId: own.id, useComputer: true, prompt: own.prompt },
    });
    expect(
      routineSaveRequest(
        { ...draft, useComputer: false },
        { ...own, useComputer: true },
        "bot-1",
        "UTC",
      ),
    ).toEqual({ update: { routineId: own.id, useComputer: false } });
    // A routine the server doesn't offer it for never sends it.
    expect(
      routineSaveRequest(
        { ...draftFromRoutine(routine), useComputer: true },
        routine,
        "bot-1",
        "UTC",
      ),
    ).toEqual({ unchanged: true });
    // Nor with an email trigger, which the server refuses it for.
    expect(
      routineSaveRequest(
        { ...draft, emailSenders: "owner", useComputer: true },
        own,
        "bot-1",
        "UTC",
      ),
    ).toEqual({ update: { routineId: own.id, emailSenders: "owner" } });
    const copy = routineSaveRequest({ ...draft, useComputer: true }, null, "bot-1", "UTC", {
      ...own,
      useComputer: true,
    });
    expect("create" in copy && copy.create).not.toHaveProperty("useComputer");
  });
  it("approves again the prompt shown when a save edits it while Use my computer is on", () => {
    const own = { ...routine, useComputer: true };
    const draft = draftFromRoutine(own);
    expect(routineSaveRequest({ ...draft, prompt: " Twice " }, own, "bot-1", "UTC")).toEqual({
      update: { routineId: own.id, prompt: "Twice", useComputer: true },
    });
    expect(routineSaveRequest({ ...draft, active: !own.active }, own, "bot-1", "UTC")).toEqual({
      update: { routineId: own.id, active: !own.active },
    });
  });
  it("creates a paused copy that keeps the triggers it can't show, but not the model", () => {
    const hooked = {
      ...routine,
      crons: [],
      webhookEnabled: true,
      eventFilters: { webhook: { contains: ["invoice"] } },
      inChat: true,
      notify: false,
      modelProvider: "openai-compatible",
      modelId: "model-1",
    };
    const copy = routineCopy(hooked, "Inbox (copy)")!;
    expect(routineSaveRequest(draftFromRoutine(copy), null, "bot-1", "UTC", copy)).toEqual({
      create: expect.objectContaining({
        name: "Inbox (copy)",
        active: false,
        crons: [],
        webhookEnabled: true,
        eventFilters: { webhook: { contains: ["invoice"] } },
        inChat: true,
        notify: false,
      }),
    });
    expect(
      routineSaveRequest(draftFromRoutine(copy), null, "bot-1", "UTC", copy),
    ).not.toHaveProperty("create.modelId");
    // Removing the only trigger still asks for one.
    const unhooked = { ...draftFromRoutine(copy), webhookEnabled: false };
    expect(routineSaveRequest(unhooked, null, "bot-1", "UTC", copy)).toEqual({ error: "trigger" });
    // A one-time routine is only set up from chat, so it has no copy.
    expect(routineCopy({ ...routine, crons: ["@once"] }, "Once (copy)")).toBeNull();
  });
  it("creates a copy in the zone of the routine it copies, not the device's", () => {
    const copy = routineCopy({ ...routine, timezone: "America/New_York" }, "Inbox (copy)")!;
    expect(
      routineSaveRequest(draftFromRoutine(copy), null, "bot-1", "Australia/Sydney", copy),
    ).toEqual({ create: expect.objectContaining({ timezone: "America/New_York" }) });
  });
  it("creates a routine with the device zone and its schedules", () => {
    const draft = {
      ...emptyRoutineDraft(),
      name: " Inbox ",
      prompt: "Summarize.",
      schedules: [defaultCronPreset()],
    };
    expect(routineSaveRequest(draft, null, "bot-1", "Asia/Tokyo")).toEqual({
      create: {
        botId: "bot-1",
        name: "Inbox",
        prompt: "Summarize.",
        crons: ["0 9 * * *"],
        timezone: "Asia/Tokyo",
        active: true,
        notify: true,
      },
    });
  });
  it("asks for a name, an instruction and a trigger before saving", () => {
    const named = { ...emptyRoutineDraft(), name: "Inbox" };
    expect(routineSaveRequest(emptyRoutineDraft(), null, "bot-1", "UTC")).toEqual({
      error: "name",
    });
    expect(routineSaveRequest(named, null, "bot-1", "UTC")).toEqual({ error: "prompt" });
    expect(routineSaveRequest({ ...named, prompt: "Go." }, null, "bot-1", "UTC")).toEqual({
      error: "trigger",
    });
  });
  it("finds nothing to save in a routine that was only opened", () => {
    expect(routineSaveRequest(draftFromRoutine(routine), routine, "bot-1", "UTC")).toEqual({
      unchanged: true,
    });
  });
  it("sends only the fields that changed", () => {
    const draft = { ...draftFromRoutine(routine), active: false };
    expect(routineSaveRequest(draft, routine, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", active: false },
    });
  });
  it("keeps a webhook as the only trigger once the last schedule goes", () => {
    const hooked = { ...routine, webhookEnabled: true };
    const draft = { ...draftFromRoutine(hooked), schedules: [] };
    expect(routineSaveRequest(draft, hooked, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", crons: [] },
    });
    expect(routineSaveRequest(draft, routine, "bot-1", "UTC")).toEqual({ error: "trigger" });
  });
  it("creates and changes an email trigger, and needs a trigger once it goes", () => {
    const draft = {
      ...emptyRoutineDraft(),
      name: "Mail",
      prompt: "File it.",
      emailSenders: "owner" as const,
    };
    expect(routineSaveRequest(draft, null, "bot-1", "UTC")).toMatchObject({
      create: { crons: [], emailSenders: "owner" },
    });
    const mailed = { ...routine, crons: [], emailSenders: "owner" as const };
    const widened = { ...draftFromRoutine(mailed), emailSenders: "domain" as const };
    expect(routineSaveRequest(widened, mailed, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", emailSenders: "domain" },
    });
    const removed = { ...draftFromRoutine(mailed), emailSenders: null };
    expect(routineSaveRequest(removed, mailed, "bot-1", "UTC")).toEqual({ error: "trigger" });
  });
  it("removes a trigger set up on web, and needs another once the last one goes", () => {
    const hooked = { ...routine, crons: [], webhookEnabled: true, githubEnabled: true };
    const opened = draftFromRoutine(hooked);
    expect(
      routineSaveRequest({ ...opened, webhookEnabled: false }, hooked, "bot-1", "UTC"),
    ).toEqual({ update: { routineId: "routine-1", webhookEnabled: false } });
    expect(
      routineSaveRequest(
        { ...opened, webhookEnabled: false, githubEnabled: false },
        hooked,
        "bot-1",
        "UTC",
      ),
    ).toEqual({ error: "trigger" });
  });
  it("preserves an HTTP watch when editing its routine from mobile", () => {
    const watched: Routine = {
      ...routine,
      crons: [],
      watch: { kind: "http", url: "https://example.com/status", everyMinutes: 5, loud: false },
    };
    const opened = draftFromRoutine(watched);
    expect(routineSaveRequest({ ...opened, name: "Status" }, watched, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", name: "Status" },
    });
    expect(routineSaveRequest({ ...opened, watch: null }, watched, "bot-1", "UTC")).toEqual({
      error: "trigger",
    });
  });
  it("never rewrites a one-shot's schedule", () => {
    const once = { ...routine, crons: ["@once"] };
    const draft = { ...draftFromRoutine(once), name: "Call Dana" };
    expect(routineSaveRequest(draft, once, "bot-1", "UTC")).toEqual({
      update: { routineId: "routine-1", name: "Call Dana" },
    });
  });
});

describe("routineDraftChanged", () => {
  it("counts an opened routine as unchanged even when it could not be saved as is", () => {
    const bare = { ...routine, crons: [] };
    expect(routineDraftChanged(draftFromRoutine(bare), bare)).toBe(false);
    expect(routineDraftChanged({ ...draftFromRoutine(bare), name: "Mail" }, bare)).toBe(true);
  });
  it("counts a new routine as changed once anything is filled in", () => {
    expect(routineDraftChanged(emptyRoutineDraft(), null)).toBe(false);
    expect(routineDraftChanged({ ...emptyRoutineDraft(), prompt: "Go." }, null)).toBe(true);
  });
});
