import { useLingui } from "@lingui/react/macro";
import { COACH_WEEK, coachWeekdayName } from "@rakazo/core";
import { useState } from "react";
import { Alert, Linking } from "react-native";
import { selectedSpaceId } from "../../../lib/api/api";
import type { PhoneKind, PhoneSchedule } from "../../../lib/coach/phone-reminders";
import {
  loadPhoneSchedules,
  phoneKinds,
  savePhoneSchedule,
} from "../../../lib/coach/phone-reminders";
import { accountQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeActionButton } from "../../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { NativeWeekdayPicker } from "../coach-native-weekdays";
import { CoachTimeRow } from "./time-row";

const defaults = { water: "10:00", meal: "12:00", workout: "17:00", shopping: "09:00" };

export function PhoneReminders({
  botId,
  onEditing,
}: {
  botId: string;
  onEditing: (active: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const labels = { water: t`Water`, meal: t`Meals`, workout: t`Workout`, shopping: t`Shopping` };
  const messages = {
    water: t`Time for a water break.`,
    meal: t`Time for a meal check-in.`,
    workout: t`Time for your workout.`,
    shopping: t`Check your shopping list.`,
  };
  const read = accountQuery(`phone-reminders:${JSON.stringify([selectedSpaceId(), botId])}`, () =>
    loadPhoneSchedules(botId),
  );
  const { data, error, refetch } = useScreenQuery(read);
  const [draft, setDraft] = useState<(PhoneSchedule & { kind: PhoneKind }) | null>(null);
  function edit(next: typeof draft) {
    setDraft(next);
    onEditing(next !== null);
  }
  const save = useSave({
    save: async ({ kind, schedule }: { kind: PhoneKind; schedule: PhoneSchedule | null }) =>
      savePhoneSchedule({ botId, kind, schedule, title: t`Coach`, body: messages[kind] }),
    stale: [read.queryKey],
    onSaved: (allowed) => {
      if (allowed) edit(null);
      else
        Alert.alert(t`Allow notifications`, t`Open settings to allow reminders on this phone.`, [
          { text: t`Cancel`, style: "cancel" },
          { text: t`Open settings`, onPress: () => void Linking.openSettings() },
        ]);
    },
    onFailed: () => {
      void refetch();
      Alert.alert(t`Could not update this reminder`, t`Check notification settings and try again.`);
    },
  });
  if (draft) {
    const { kind, time, days } = draft;
    return (
      <>
        <SettingsGroup label={labels[kind]}>
          <CoachTimeRow
            title={t`Time`}
            value={time}
            onChange={(time) => edit({ ...draft, time })}
          />
        </SettingsGroup>
        <NativeWeekdayPicker
          sessionName={labels[kind]}
          value={days}
          emptyLabel={t`Choose days`}
          onChange={(days) => edit({ ...draft, days })}
        />
        <NativeActionButton
          label={t`Save reminder`}
          tone="brand"
          busy={save.pending && save.input?.schedule != null}
          disabled={save.pending || !days.length}
          onPress={() => save.run({ kind, schedule: { time, days } })}
        />
        <SettingsGroup>
          {data?.[kind] ? (
            <SettingsRow
              title={t`Turn off reminder`}
              onPress={save.pending ? undefined : () => save.run({ kind, schedule: null })}
            />
          ) : null}
          <SettingsRow title={t`Cancel`} onPress={save.pending ? undefined : () => edit(null)} />
        </SettingsGroup>
      </>
    );
  }
  return (
    <SettingsGroup label={t`On this phone`} footer={t`Uses your phone’s local time, even offline.`}>
      {error ? (
        <SettingsRow title={t`Retry loading reminders`} onPress={() => void refetch()} />
      ) : data ? (
        phoneKinds.map((kind) => {
          const entry = data[kind];
          const repeat =
            entry?.days.length === 7
              ? t`Daily`
              : entry?.days.map((day) => coachWeekdayName(day, i18n.locale, "short")).join(", ");
          const [hour, minute] = (entry?.time ?? defaults[kind]).split(":").map(Number);
          const formatted = new Intl.DateTimeFormat(undefined, {
            hour: "numeric",
            minute: "numeric",
          }).format(new Date(2024, 0, 1, hour, minute));
          return (
            <SettingsRow
              key={kind}
              title={labels[kind]}
              value={entry ? formatted : t`Off`}
              detail={repeat}
              chevron="right"
              onPress={() =>
                edit({
                  kind,
                  time: entry?.time ?? defaults[kind],
                  days: entry?.days ?? (kind === "shopping" ? [6] : [...COACH_WEEK]),
                })
              }
            />
          );
        })
      ) : (
        <SettingsRow title={t`Loading…`} />
      )}
    </SettingsGroup>
  );
}
