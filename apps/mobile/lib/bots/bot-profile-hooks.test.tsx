// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act, createElement, useEffect } from "react";

import type { Root } from "react-dom/client";

import { createRoot } from "react-dom/client";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MobileBot, MobileGroup } from "../api/api";

import { useBotProfile } from "../bot-profile";

import { useGroupSettings } from "../group-settings";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  capture: vi.fn(),
  alert: vi.fn(),
  resume: vi.fn(),
  dismiss: vi.fn(),
  owner: "owner:a",
  focus: 0,
  listeners: new Set<() => void>(),
  saved: vi.fn(),
  removed: vi.fn(),
}));

vi.mock("../api-request-owner", () => ({
  mobileRequestOwner: () => mocks.owner,
  subscribeMobileRequestOwner: (callback: () => void) => {
    mocks.listeners.add(callback);
    return () => mocks.listeners.delete(callback);
  },
}));

vi.mock("../api/api", () => ({
  rpc: mocks.rpc,
  captureApiRequestContext: mocks.capture,
  loadSessionToken: async () => "session-token",
}));

vi.mock("../notifications/live-notifications", () => ({
  resumeLiveNotifications: mocks.resume,
  dismissThreadNotifications: mocks.dismiss,
}));

vi.mock("react-native", () => ({ Alert: { alert: mocks.alert } }));
vi.mock("expo-router", () => ({
  useFocusEffect: (effect: () => undefined | (() => void)) =>
    useEffect(effect, [effect, mocks.focus]),
}));

vi.mock("../i18n/i18n", () => {
  const t = (value: string) => value;
  return { t, useI18n: () => ({ t }) };
});

const bot = (notifyOnFinish = true, name = "Bot A") =>
  ({ id: "bot-a", name, threadId: "thread-a", notifyOnFinish }) as MobileBot;

const group = (name = "Team", members = ["bot-a", "bot-b"]) =>
  ({ id: "group-a", name, members: members.map((botId) => ({ botId })) }) as MobileGroup;

const context = { apiBase: "https://example.test", headers: { "x-rakazo-space-id": "space-a" } };

describe("native bot profiles and group navigation", () => {
  let root: Root;
  let profile: ReturnType<typeof useBotProfile>;
  let settings: ReturnType<typeof useGroupSettings>;
  function Profile({ id = "bot-a" }: { id?: string }) {
    profile = useBotProfile(id);
    return null;
  }
  function Group() {
    settings = useGroupSettings("group-a", mocks.saved, mocks.removed);
    return null;
  }
  const render = async (kind: "bot" | "group" = "bot", id?: string) => {
    await act(async () =>
      root.render(kind === "bot" ? createElement(Profile, { id }) : createElement(Group)),
    );
  };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.owner = "owner:a";
    mocks.focus = 0;
    mocks.listeners.clear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    root = createRoot(document.createElement("div"));
    mocks.capture.mockResolvedValue(context);
    mocks.resume.mockResolvedValue(undefined);
    mocks.dismiss.mockResolvedValue(undefined);
    mocks.rpc.mockImplementation(async (method: string) => {
      if (method === "bots/get") return bot();
      if (method === "computer/status") return { state: "running" };
      if (method === "routines/list")
        return [{ active: true }, { active: false }, { active: true }];
      if (method === "groups/list") return [group()];
      if (method === "bots/list") return [bot(), { id: "archived", archivedAt: "yesterday" }];
      return {};
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  it("loads one captured scope and refreshes name, status, and counts on return", async () => {
    await render();
    expect(profile.bot?.name).toBe("Bot A");
    expect(profile.computer?.state).toBe("running");
    expect(profile.activeRoutines).toBe(2);
    for (const [, , options] of mocks.rpc.mock.calls)
      expect(options).toEqual({ requestContext: context, skipSpaceAuthRecovery: true });
    mocks.rpc.mockImplementation(async (method) =>
      method === "bots/get"
        ? bot(false, "Renamed")
        : method === "routines/list"
          ? []
          : { state: "suspended" },
    );
    mocks.focus++;
    await render();
    expect(profile.bot?.name).toBe("Renamed");
    expect(profile.bot?.notifyOnFinish).toBe(false);
    expect(profile.activeRoutines).toBe(0);
    expect(profile.computer?.state).toBe("suspended");
  });
  it("preserves two concurrent preferences across a focus reload", async () => {
    await render();
    const notification = deferred<void>(),
      daily = deferred<void>();
    mocks.rpc.mockImplementation(async (method, input) =>
      method === "bots/update"
        ? input.dailyCheckIns === undefined
          ? notification.promise
          : daily.promise
        : method === "bots/get"
          ? { ...bot(), dailyCheckIns: false }
          : [],
    );
    await act(async () => {
      profile.setNotifyOnFinish(false);
      profile.setDailyCheckIns(true);
    });
    mocks.focus++;
    await render();
    expect(profile.bot).toMatchObject({ notifyOnFinish: false, dailyCheckIns: true });
    await act(async () => notification.resolve());
    mocks.focus++;
    await render();
    expect(profile.bot).toMatchObject({ notifyOnFinish: false, dailyCheckIns: true });
    await act(async () => daily.resolve());
    expect(
      mocks.rpc.mock.calls.filter(([method]) => method === "bots/update").map(([, input]) => input),
    ).toEqual([
      { botId: "bot-a", notifyOnFinish: false },
      { botId: "bot-a", dailyCheckIns: true },
    ]);
  });
  it("rolls back rejected daily check-ins", async () => {
    await render();
    mocks.rpc.mockRejectedValueOnce(new Error("Synthetic failure"));
    await act(async () => profile.setDailyCheckIns(true));
    expect(profile.bot?.dailyCheckIns).toBe(false);
    expect(mocks.alert).toHaveBeenCalledWith("Could not save bot", "Synthetic failure");
  });
  it.each(["owner", "bot", "unmount"])(
    "does not continue queued daily writes after %s changes",
    async (change) => {
      await render();
      const pending = deferred<void>();
      mocks.rpc.mockImplementation(async (method) =>
        method === "bots/update" ? pending.promise : method === "bots/get" ? bot() : [],
      );
      await act(async () => profile.setDailyCheckIns(true));
      await act(async () => profile.setDailyCheckIns(false));
      if (change === "owner") {
        mocks.owner = "owner:b";
        await act(async () => {
          for (const listener of mocks.listeners) listener();
        });
      } else if (change === "bot") await render("bot", "bot-b");
      else act(() => root.render(null));
      await act(async () => pending.resolve());
      expect(mocks.rpc.mock.calls.filter(([method]) => method === "bots/update")).toHaveLength(1);
      expect(mocks.alert).not.toHaveBeenCalled();
    },
  );
  it("serializes notification writes while keeping the latest switch position", async () => {
    await render();
    const first = deferred<void>();
    mocks.rpc.mockImplementation(async (method) => (method === "bots/update" ? first.promise : {}));
    await act(async () => profile.setNotifyOnFinish(false));
    expect(profile.bot?.notifyOnFinish).toBe(false);
    await act(async () => profile.setNotifyOnFinish(true));
    expect(profile.bot?.notifyOnFinish).toBe(true);
    expect(mocks.rpc.mock.calls.filter(([method]) => method === "bots/update")).toHaveLength(1);
    mocks.rpc.mockImplementation(async () => ({}));
    await act(async () => first.resolve());
    expect(
      mocks.rpc.mock.calls
        .filter(([method]) => method === "bots/update")
        .map(([, input]) => input.notifyOnFinish),
    ).toEqual([false, true]);
    expect(mocks.resume).toHaveBeenCalledWith(context.apiBase, "session-token", "space-a");
    expect(mocks.dismiss).toHaveBeenCalledWith({ threadId: "thread-a" });
  });
  it("rolls a failed notification write back and allows a retry", async () => {
    await render();
    mocks.rpc.mockRejectedValueOnce(new Error("offline"));
    await act(async () => profile.setNotifyOnFinish(false));
    expect(profile.bot?.notifyOnFinish).toBe(true);
    expect(mocks.alert).toHaveBeenCalledWith("Could not update notifications", "offline");
    await act(async () => profile.setNotifyOnFinish(false));
    expect(profile.bot?.notifyOnFinish).toBe(false);
  });
  it("does not overwrite a newer switch with an overlapping read", async () => {
    await render();
    const read = deferred<MobileBot>();
    mocks.rpc.mockImplementation(async (method) =>
      method === "bots/get" ? read.promise : method === "routines/list" ? [] : {},
    );
    mocks.focus++;
    await render();
    await act(async () => profile.setNotifyOnFinish(false));
    await act(async () => read.resolve(bot(true, "Renamed")));
    expect(profile.bot?.name).toBe("Renamed");
    expect(profile.bot?.notifyOnFinish).toBe(false);
  });
  it("contains optional read errors and retries a failed bot read", async () => {
    mocks.rpc.mockRejectedValue(new Error("offline"));
    await render();
    expect(profile.error).toBe("offline");
    expect(profile.bot).toBeNull();
    mocks.rpc.mockImplementation(async (method) => {
      if (method === "bots/get") return bot();
      throw new Error("optional offline");
    });
    await act(async () => {
      profile.reload();
    });
    expect(profile.error).toBeNull();
    expect(profile.bot).not.toBeNull();
    expect(profile.computer).toBeNull();
    expect(profile.activeRoutines).toBeUndefined();
  });
  it("immediately hides old-owner details and ignores a late read", async () => {
    const old = deferred<MobileBot>();
    mocks.rpc.mockImplementation(async (method) => (method === "bots/get" ? old.promise : []));
    await render();
    mocks.owner = "owner:b";
    mocks.rpc.mockImplementation(async (method) =>
      method === "bots/get" ? bot(false, "New owner") : [],
    );
    await act(async () => {
      for (const listener of mocks.listeners) listener();
    });
    expect(profile.bot?.name).toBe("New owner");
    await act(async () => old.resolve(bot(true, "Old owner")));
    expect(profile.bot?.name).toBe("New owner");
  });
  it.each(["owner", "bot", "unmount"])(
    "does not continue queued notification writes after %s changes",
    async (change) => {
      await render();
      const pending = deferred<void>();
      mocks.rpc.mockImplementation(async (method) =>
        method === "bots/update" ? pending.promise : method === "bots/get" ? bot() : [],
      );
      await act(async () => profile.setNotifyOnFinish(false));
      await act(async () => profile.setNotifyOnFinish(true));
      if (change === "owner") {
        mocks.owner = "owner:b";
        await act(async () => {
          for (const listener of mocks.listeners) listener();
        });
      } else if (change === "bot") await render("bot", "bot-b");
      else act(() => root.render(null));
      await act(async () => pending.resolve());
      expect(mocks.rpc.mock.calls.filter(([method]) => method === "bots/update")).toHaveLength(1);
      expect(mocks.resume).not.toHaveBeenCalled();
      expect(mocks.alert).not.toHaveBeenCalled();
    },
  );
  it("ignores an obsolete focus read even if the newer one fails", async () => {
    const old = deferred<MobileBot>();
    mocks.rpc.mockImplementation(async (method) => (method === "bots/get" ? old.promise : []));
    await render();
    mocks.focus++;
    mocks.rpc.mockRejectedValue(new Error("current error"));
    await render();
    await act(async () => old.resolve(bot()));
    expect(profile.error).toBe("current error");
    expect(profile.bot).toBeNull();
  });
  it("refreshes group bot names without losing unsaved edits", async () => {
    await render("group");
    act(() => {
      settings.setName("Draft");
      settings.setSelected(["bot-a", "bot-c"]);
    });
    mocks.rpc.mockImplementation(async (method) =>
      method === "groups/list" ? [group("Renamed remotely")] : [bot(true, "Renamed bot")],
    );
    mocks.focus++;
    await render("group");
    expect(settings.name).toBe("Draft");
    expect(settings.selected).toEqual(["bot-a", "bot-c"]);
    expect(settings.bots[0]?.name).toBe("Renamed bot");
  });
  it("saves membership with an expected roster and rejects duplicate taps", async () => {
    await render("group");
    expect(settings.bots).toHaveLength(1);
    act(() => settings.setSelected(["bot-a", "bot-c"]));
    const pending = deferred<void>();
    mocks.rpc.mockImplementation(async () => pending.promise);
    let first!: Promise<void>;
    act(() => {
      first = settings.save();
      void settings.save();
    });
    await act(async () => {});
    expect(mocks.rpc.mock.calls.filter(([method]) => method === "groups/update")).toEqual([
      [
        "groups/update",
        { groupId: "group-a", botIds: ["bot-a", "bot-c"], expectedBotIds: ["bot-a", "bot-b"] },
        { requestContext: context, skipSpaceAuthRecovery: true },
      ],
    ]);
    await act(async () => {
      pending.resolve();
      await first;
    });
    expect(mocks.saved).toHaveBeenCalledTimes(1);
  });
  it("does not save a draft or confirm deletion in a different owner", async () => {
    await render("group");
    const save = settings.save;
    act(() => settings.remove());
    const confirm = mocks.alert.mock.calls[0]![2][1].onPress;
    mocks.owner = "owner:b";
    await act(async () => {
      await save();
      confirm();
      for (const listener of mocks.listeners) listener();
    });
    expect(
      mocks.rpc.mock.calls.some(
        ([method]) => method === "groups/remove" || method === "groups/update",
      ),
    ).toBe(false);
  });
  it("does not navigate or show old errors when a save completes after a switch", async () => {
    await render("group");
    act(() => settings.setName("Draft"));
    const pending = deferred<void>();
    mocks.rpc.mockImplementation(async (method) =>
      method === "groups/update" ? pending.promise : method === "groups/list" ? [group()] : [],
    );
    let save!: Promise<void>;
    act(() => {
      save = settings.save();
    });
    await act(async () => {});
    mocks.owner = "owner:b";
    await act(async () => {
      for (const listener of mocks.listeners) listener();
    });
    await act(async () => {
      pending.reject(new Error("old write error"));
      await save;
    });
    expect(mocks.saved).not.toHaveBeenCalled();
    expect(settings.error).toBeNull();
  });
  it("keeps group update errors retryable and validates local draft limits", async () => {
    await render("group");
    act(() => settings.setName("x".repeat(81)));
    await act(async () => {
      await settings.save();
    });
    expect(mocks.saved).not.toHaveBeenCalled();
    act(() => settings.setName("Valid"));
    mocks.rpc.mockRejectedValueOnce(new Error("conflict"));
    await act(async () => {
      await settings.save();
    });
    expect(settings.error).toBe("conflict");
    expect(settings.pending).toBe(false);
    await act(async () => {
      await settings.save();
    });
    expect(mocks.saved).toHaveBeenCalledTimes(1);
  });
});
