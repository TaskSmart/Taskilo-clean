import { ph, t } from "@lingui/core/macro";
import type { Routine, RoutineEventTrigger } from "@rakazo/contracts";
import { formatCron, formatRoutineEnd } from "@rakazo/core";
import { cronLabels } from "@rakazo/i18n/cron";
import { routineEventFilterText } from "@rakazo/i18n/routine-event";
import { dateLocaleForUi, getActiveUiLocale, t as translate } from "../i18n/i18n";

/** Triggers configured elsewhere that this editor may explicitly remove. */
export type RoutineWebTrigger = "webhookEnabled" | "githubEnabled" | "messageProvider" | "watch";

export function routineWebTriggers(routine: Pick<Routine, RoutineWebTrigger>): Array<{
  key: RoutineWebTrigger;
  label: string;
}> {
  return [
    ...(routine.webhookEnabled
      ? [{ key: "webhookEnabled" as const, label: translate("Webhook") }]
      : []),
    ...(routine.githubEnabled
      ? [{ key: "githubEnabled" as const, label: translate("Git event") }]
      : []),
    ...(routine.messageProvider
      ? [
          {
            key: "messageProvider" as const,
            label:
              routine.messageProvider === "slack"
                ? translate("Slack message")
                : routine.messageProvider === "teams"
                  ? translate("Teams message")
                  : translate("Message event"),
          },
        ]
      : []),
    ...(routine.watch
      ? [{ key: "watch" as const, label: translate("When something changes") }]
      : []),
  ];
}

export function routineStatusLine(routine: Routine): string {
  const triggers = [
    ...routine.crons.map((cron) => formatCron(cron)),
    ...(routine.watch ? [translate("When something changes")] : []),
    ...(routine.webhookEnabled ? [translate("Webhook")] : []),
    ...(routine.githubEnabled ? [translate("Git event")] : []),
    ...(routine.messageProvider === "slack"
      ? [translate("Slack message")]
      : routine.messageProvider === "teams"
        ? [translate("Teams message")]
        : routine.messageProvider
          ? [translate("Message event")]
          : []),
  ].join(", ");
  return [routine.active ? translate("Active") : translate("Paused"), triggers, routine.timezone]
    .filter(Boolean)
    .join("\n");
}

/** The triggers that aren't schedules, by name. */
const EVENT_TRIGGER: Partial<Record<RoutineWebTrigger, RoutineEventTrigger>> = {
  webhookEnabled: "webhook",
  githubEnabled: "git",
  messageProvider: "chat",
  watch: "watch",
};

/** The triggers that aren't schedules, by name, each with what narrows its events. */
export function routineTriggerNames(routine: Routine): string[] {
  const locale = getActiveUiLocale();
  const narrowed = (label: string, trigger: RoutineEventTrigger | undefined) => {
    const words = trigger
      ? routineEventFilterText(trigger, routine.eventFilters[trigger], locale)
      : "";
    return words ? t`${label} with ${words}` : label;
  };
  const web = routineWebTriggers(routine);
  const named = (keys: RoutineWebTrigger[]) =>
    web
      .filter((trigger) => keys.includes(trigger.key))
      .map((trigger) => narrowed(trigger.label, EVENT_TRIGGER[trigger.key]));
  return [
    ...named(["webhookEnabled", "githubEnabled", "messageProvider"]),
    ...(routine.emailSenders ? [narrowed(t`When an email arrives`, "email")] : []),
    ...named(["watch"]),
  ];
}

function routineTriggers(routine: Routine): string {
  const labels = cronLabels(getActiveUiLocale());
  const end = routine.endsAt
    ? formatRoutineEnd(routine.endsAt, routine.timezone, dateLocaleForUi())
    : null;
  return [
    ...routine.crons.map((cron) => formatCron(cron, labels)),
    ...routineTriggerNames(routine),
    ...(end ? [t`until ${end}`] : []),
  ].join(", ");
}

/** Triggers with their zone in parentheses, or whichever of the two exists. */
function routineSchedule(routine: Routine, zone: string | undefined): string {
  const triggers = routineTriggers(routine);
  return triggers && zone ? `${triggers} (${zone})` : triggers || zone || "";
}

/** One line per trigger for a routine's detail; schedules name their zone when it isn't the device's. */
export function routineTriggerRows(routine: Routine, deviceTimeZone: string | undefined): string[] {
  const labels = cronLabels(getActiveUiLocale());
  const zone = routine.timezone === deviceTimeZone ? "" : ` (${routine.timezone})`;
  return [
    ...routine.crons.map((cron) => `${formatCron(cron, labels)}${zone}`),
    ...routineTriggerNames(routine),
  ];
}

/**
 * A list row: the schedule, its zone only when it isn't the device's, "Paused" only when paused,
 * and its owner's name only when it is another member's.
 */
export function routineRowDetail(routine: Routine, deviceTimeZone: string | undefined): string {
  return [
    routineSchedule(routine, routine.timezone === deviceTimeZone ? undefined : routine.timezone),
    routine.active ? (routine.scheduleDelayed ? t`Schedule delayed` : "") : t`Paused`,
    routine.runsAs && !routine.runsAs.isViewer ? routine.runsAs.name : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** A list row's name for screen readers, with whether its switch is on. */
export function routineRowLabel(routine: Routine): string {
  return routine.active
    ? t`${ph({ name: routine.name })}, On`
    : t`${ph({ name: routine.name })}, Off`;
}

/** The device's IANA time zone, or undefined when the runtime can't tell. */
export function deviceTimeZone(): string | undefined {
  try {
    return globalThis.Intl?.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
