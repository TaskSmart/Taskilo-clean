import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { currentSessionGeneration } from "../api/session";
import { coachDeviceScope, coachOwnerKey } from "./device-seal";

export const phoneKinds = ["water", "meal", "workout", "shopping"] as const;
export type PhoneKind = (typeof phoneKinds)[number];
export type PhoneSchedule = { time: string; days: number[] };
export type PhoneSchedules = Partial<Record<PhoneKind, PhoneSchedule>>;
const prefix = "coach-clock.";
const channelId = "coach-reminders";

let pending: Promise<unknown> = Promise.resolve();
function serialize<T>(work: () => Promise<T>) {
  const next = pending.then(work, work);
  pending = next;
  return next;
}

export function readPhoneSchedules(owner: string, ids: string[]) {
  const schedules: PhoneSchedules = {};
  const base = `${prefix}${owner}.`;
  for (const id of ids) {
    if (!id.startsWith(base)) continue;
    const [name, time = "", day = ""] = id.slice(base.length).split(".");
    const kind = phoneKinds.find((k) => k === name);
    if (!kind || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !/^[0-6]$/.test(day)) continue;
    const schedule: PhoneSchedule = schedules[kind] ?? { time, days: [] };
    schedules[kind] = schedule;
    if (schedule.time === time) schedule.days.push(Number(day));
  }
  return schedules;
}

async function context(botId: string) {
  const scope = await coachDeviceScope();
  return {
    owner: await coachOwnerKey(scope, botId),
    spaceId: scope.spaceId,
    generation: scope.sessionGeneration,
  };
}

async function scheduled() {
  return (await Notifications.getAllScheduledNotificationsAsync()).map((row) => row.identifier);
}

export function loadPhoneSchedules(botId: string) {
  return serialize(async () => readPhoneSchedules((await context(botId)).owner, await scheduled()));
}

export function clearPhoneReminders() {
  return serialize(async () => {
    const ids = (await scheduled()).filter((id) => id.startsWith(prefix));
    await Promise.all(ids.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
  });
}

export function savePhoneSchedule(input: {
  botId: string;
  kind: PhoneKind;
  schedule: PhoneSchedule | null;
  title: string;
  body: string;
}) {
  const generation = currentSessionGeneration();
  return serialize(async () => {
    const { botId, kind, schedule, title, body } = input;
    const { owner, spaceId, generation: verified } = await context(botId);
    const base = `${prefix}${owner}.${kind}.`;
    const before = (await scheduled()).filter((id) => id.startsWith(base));
    const keep = new Set<string>();
    const created: string[] = [];
    const ensureCurrent = () => {
      if (generation !== verified || generation !== currentSessionGeneration())
        throw new Error("Session changed");
    };
    ensureCurrent();
    try {
      if (schedule) {
        if (Platform.OS === "android")
          await Notifications.setNotificationChannelAsync(channelId, {
            name: title,
            importance: Notifications.AndroidImportance.DEFAULT,
          });
        if (!(await Notifications.requestPermissionsAsync()).granted) return false;
        const [hour, minute] = schedule.time.split(":").map(Number);
        for (const day of schedule.days) {
          ensureCurrent();
          const identifier = `${base}${schedule.time}.${day}`;
          keep.add(identifier);
          if (before.includes(identifier)) continue;
          await Notifications.scheduleNotificationAsync({
            identifier,
            content: {
              title,
              body,
              sound: "default",
              data: { kind: "coach_reminder", botId, spaceId },
            },
            trigger: {
              type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
              weekday: day + 1,
              hour,
              minute,
              channelId,
            },
          });
          created.push(identifier);
        }
      }
      ensureCurrent();
    } catch (error) {
      await Promise.all(created.map((id) => Notifications.cancelScheduledNotificationAsync(id)));
      throw error;
    }
    await Promise.all(
      before
        .filter((id) => !keep.has(id))
        .map((id) => Notifications.cancelScheduledNotificationAsync(id)),
    );
    return true;
  });
}
