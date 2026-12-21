import { beforeEach, expect, it, vi } from "vitest";
import { clearPhoneReminders, loadPhoneSchedules, savePhoneSchedule } from "./phone-reminders";

const device = vi.hoisted(() => ({
  requests: new Map<string, { trigger: unknown; content: unknown }>(),
  granted: true,
  generation: 1,
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => device.generation }));
vi.mock("./device-seal", () => ({
  coachDeviceScope: async () => ({ spaceId: "space", sessionGeneration: 1 }),
  coachOwnerKey: async (_scope: unknown, bot: string) => bot,
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  SchedulableTriggerInputTypes: { WEEKLY: "weekly" },
  setNotificationChannelAsync: vi.fn(),
  requestPermissionsAsync: async () => ({ granted: device.granted }),
  getAllScheduledNotificationsAsync: async () =>
    [...device.requests.keys()].map((identifier) => ({ identifier })),
  cancelScheduledNotificationAsync: async (id: string) => {
    device.requests.delete(id);
  },
  scheduleNotificationAsync: vi.fn(
    async (req: { identifier: string; trigger: unknown; content: unknown }) => {
      device.requests.set(req.identifier, req);
      return req.identifier;
    },
  ),
}));

import * as Notifications from "expo-notifications";

const water = {
  botId: "coach",
  kind: "water",
  title: "Coach",
  body: "Water",
  schedule: { time: "08:05", days: [0, 6] },
} as const;
const save = (days = [0, 6], time = "08:05") =>
  savePhoneSchedule({ ...water, schedule: { time, days } });
beforeEach(() => {
  device.requests.clear();
  device.granted = true;
  device.generation = 1;
  vi.clearAllMocks();
});
it("schedules in local time and restores the selected weekdays after reopening", async () => {
  await save();
  expect([...device.requests.values()].map((req) => req.trigger)).toEqual(
    [1, 7].map((weekday) => ({
      type: "weekly",
      weekday,
      hour: 8,
      minute: 5,
      channelId: "coach-reminders",
    })),
  );
  expect([...device.requests.values()][0]?.content).toMatchObject({
    data: { botId: "coach", spaceId: "space" },
  });
  expect(await loadPhoneSchedules("coach")).toEqual({ water: water.schedule });
  expect(await loadPhoneSchedules("other")).toEqual({});
});
it("keeps unchanged days and cancels removed ones without requiring permission to turn off", async () => {
  await save();
  await save([6]);
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
  expect(device.requests.size).toBe(1);
  device.granted = false;
  expect(await save([1])).toBe(false);
  expect(device.requests.size).toBe(1);
  await savePhoneSchedule({ ...water, schedule: null });
  expect(device.requests.size).toBe(0);
});
it("rolls back a partial replacement if the OS rejects the next day", async () => {
  await save();
  const original = vi.mocked(Notifications.scheduleNotificationAsync).getMockImplementation()!;
  vi.mocked(Notifications.scheduleNotificationAsync)
    .mockImplementationOnce(original)
    .mockRejectedValueOnce(new Error("full"));
  await expect(save([1, 2], "09:00")).rejects.toThrow("full");
  expect(device.requests.size).toBe(2);
  expect(await loadPhoneSchedules("coach")).toEqual({ water: water.schedule });
});
it("clears only Coach alarms at sign out and rejects a stale edit", async () => {
  device.requests.set("another-feature", { trigger: {}, content: {} });
  await save();
  const stale = save([2]);
  device.generation++;
  await expect(stale).rejects.toThrow("Session changed");
  await clearPhoneReminders();
  expect([...device.requests.keys()]).toEqual(["another-feature"]);
});
