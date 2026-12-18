import { chatSnoozed } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import * as Notifications from "expo-notifications";
import { registerSessionDiskCache } from "../api/session";

type InboxChats = {
  bots: readonly { unread?: boolean; snoozedUntil?: string | null }[];
  groups: readonly { unread?: boolean; snoozedUntil?: string | null }[];
};

let written: number | null = null;
let generation = 0;
let writes: Promise<void> = Promise.resolve();

/** Counts bot and group dots across the visible inbox, excluding future snoozes. */
export function unreadChatCount(spaces: readonly InboxChats[], now = Date.now()): number {
  return spaces.reduce(
    (count, space) =>
      count +
      [...space.bots, ...space.groups].filter((chat) => chat.unread && !chatSnoozed(chat, now))
        .length,
    0,
  );
}

/** A push may have changed the icon while the app was suspended. */
export function forgetAppBadge(): void {
  generation++;
  written = null;
}

/** Serial writes keep a slower old count from covering a newer count or session clear. */
export function syncAppBadge(count: number): Promise<void> {
  return writeAppBadge(count);
}

function writeAppBadge(count: number, clearing = false): Promise<void> {
  const owner = generation;
  const task = writes.then(async () => {
    if (!clearing && (owner !== generation || count === written)) return;
    const saved =
      (await bestEffort(
        "app badge set badge count async",
        Notifications.setBadgeCountAsync(count),
      )) ?? false;
    if (owner === generation) written = saved ? count : null;
  });
  writes = bestEffort("app badge write app badge", task);
  return task;
}

/** Capture at the start of a live inbox load; saved/offline inboxes have no generation. */
export function appBadgeGeneration(): number {
  return generation;
}

export function syncInboxAppBadge(count: number, loadedGeneration: number | null): Promise<void> {
  return loadedGeneration === generation ? syncAppBadge(count) : Promise.resolve();
}

export function clearAppBadge(): Promise<void> {
  forgetAppBadge();
  // A later foreground invalidation must not discard a pending sign-out clear.
  return writeAppBadge(0, true);
}

registerSessionDiskCache(() => {
  void bestEffort("app badge clear app badge", clearAppBadge());
});
