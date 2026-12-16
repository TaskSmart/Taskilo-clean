import { deferred } from "@rakazo/core/test-async";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionCaches = vi.hoisted(() => new Set<() => void>());
vi.mock("../api/session", () => ({
  registerSessionDiskCache: (clear: () => void) => sessionCaches.add(clear),
}));

vi.mock("expo-notifications", () => ({ setBadgeCountAsync: vi.fn(async () => true) }));

import * as Notifications from "expo-notifications";

async function load() {
  vi.resetModules();
  return import("./app-badge");
}

beforeEach(() => vi.mocked(Notifications.setBadgeCountAsync).mockReset().mockResolvedValue(true));

describe("app icon badge", () => {
  it("counts unread chats, bots and groups, across every Space", async () => {
    const { unreadChatCount } = await load();
    expect(
      unreadChatCount([
        { bots: [{ unread: true }, { unread: false }], groups: [{ unread: true }] },
        { bots: [{ unread: true }], groups: [] },
      ]),
    ).toBe(3);
    expect(unreadChatCount([])).toBe(0);
  });

  it("writes only when the count changes and retries after a failed write", async () => {
    const { syncAppBadge } = await load();
    await syncAppBadge(2);
    await syncAppBadge(2);
    expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[2]]);
    vi.mocked(Notifications.setBadgeCountAsync).mockResolvedValueOnce(false);
    await syncAppBadge(0);
    await syncAppBadge(0);
    expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[2], [0], [0]]);
  });

  it("writes the same count again once a push may have changed the icon", async () => {
    const { forgetAppBadge, syncAppBadge } = await load();
    await syncAppBadge(2);
    // A background push set the icon to 1; back in the app the inbox still counts 2.
    forgetAppBadge();
    await syncAppBadge(2);
    expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[2], [2]]);
  });
});

it("waits for a fresh inbox after foreground and ignores old requests", async () => {
  const badge = await load();
  const before = badge.appBadgeGeneration();
  await badge.syncInboxAppBadge(2, before);
  badge.forgetAppBadge();
  await badge.syncInboxAppBadge(0, before);
  expect(Notifications.setBadgeCountAsync).toHaveBeenCalledTimes(1);
  await badge.syncInboxAppBadge(2, badge.appBadgeGeneration());
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[2], [2]]);
});
it("clears a session badge even if the cached count is zero", async () => {
  const badge = await load();
  await badge.syncAppBadge(0);
  const old = badge.appBadgeGeneration();
  await badge.clearAppBadge();
  await badge.syncInboxAppBadge(3, old);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[0], [0]]);
});

it("does not write before a live inbox has loaded", async () => {
  const badge = await load();
  await badge.syncInboxAppBadge(0, null);
  expect(Notifications.setBadgeCountAsync).not.toHaveBeenCalled();
});

it("excludes future snoozes and restores dots when they wake", async () => {
  const badge = await load();
  const now = Date.parse("2026-11-15T10:00:00Z");
  const spaces = [
    {
      bots: [{ unread: true, snoozedUntil: new Date(now + 1000).toISOString() }],
      groups: [{ unread: true, snoozedUntil: new Date(now - 1).toISOString() }],
    },
  ];
  expect(badge.unreadChatCount(spaces, now)).toBe(1);
  expect(badge.unreadChatCount(spaces, now + 1000)).toBe(2);
});

it("serializes slow writes so the latest count wins", async () => {
  const badge = await load();
  let finish!: (value: boolean) => void;
  vi.mocked(Notifications.setBadgeCountAsync).mockImplementationOnce(() => {
    const pendingResult = deferred<boolean>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  const first = badge.syncAppBadge(3);
  await Promise.resolve();
  const latest = badge.syncAppBadge(1);
  expect(Notifications.setBadgeCountAsync).toHaveBeenCalledTimes(1);
  finish(true);
  await Promise.all([first, latest]);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[3], [1]]);
});

it("a session clear wins over an in-flight write and discards queued old counts", async () => {
  const badge = await load();
  let finish!: (value: boolean) => void;
  vi.mocked(Notifications.setBadgeCountAsync).mockImplementationOnce(() => {
    const pendingResult = deferred<boolean>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  const first = badge.syncAppBadge(5);
  await Promise.resolve();
  const queued = badge.syncAppBadge(4);
  const clear = badge.clearAppBadge();
  finish(true);
  await Promise.all([first, queued, clear]);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[5], [0]]);
});

it("retries a rejected native write", async () => {
  const badge = await load();
  vi.mocked(Notifications.setBadgeCountAsync).mockRejectedValueOnce(new Error("unavailable"));
  await badge.syncAppBadge(2);
  await badge.syncAppBadge(2);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[2], [2]]);
});

it("keeps a pending session clear when foreground invalidates the generation again", async () => {
  const badge = await load();
  let finish!: (value: boolean) => void;
  vi.mocked(Notifications.setBadgeCountAsync).mockImplementationOnce(() => {
    const pendingResult = deferred<boolean>();
    finish = pendingResult.resolve;
    return pendingResult.promise;
  });
  const old = badge.syncAppBadge(5);
  await Promise.resolve();
  const clear = badge.clearAppBadge();
  badge.forgetAppBadge();
  finish(true);
  await Promise.all([old, clear]);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[5], [0]]);
});

it("registers badge invalidation for every session or server change", async () => {
  sessionCaches.clear();
  const badge = await load();
  await badge.syncAppBadge(3);
  const old = badge.appBadgeGeneration();
  expect(sessionCaches.size).toBe(1);
  for (const clear of sessionCaches) clear();
  await badge.syncInboxAppBadge(8, old);
  await badge.syncAppBadge(0);
  expect(vi.mocked(Notifications.setBadgeCountAsync).mock.calls).toEqual([[3], [0]]);
});
