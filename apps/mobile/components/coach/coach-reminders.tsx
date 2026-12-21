import { useLingui } from "@lingui/react/macro";
import type { CoachReminderChoices, CoachReminderSettings, Routine } from "@rakazo/contracts";
import { useState } from "react";
import { ActivityIndicator, ScrollView, Text, View } from "react-native";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import { useMobileTokens } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { NativeActionButton } from "../native/native-action-button";
import { SettingsGroup, SettingsSwitch } from "../settings/settings-group";

import { PhoneReminders } from "./reminders/phone-reminders";
import { CoachTimeRow } from "./reminders/time-row";

export { CoachTimeRow } from "./reminders/time-row";

export function NativeCoachReminders({ botId, onDone }: { botId: string; onDone: () => void }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [editing, setEditing] = useState(false);
  const result = useScreenQuery(rpcQuery("coach/reminders", { botId }));
  const routines = useScreenQuery(rpcQuery("routines/list", { botId }));
  useScreenHeader({
    title: t`Reminders`,
    action: { label: t`Overview`, prominence: "secondary", onPress: onDone },
  });
  const error = result.error ?? routines.error;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}
    >
      <PhoneReminders key={botId} botId={botId} onEditing={setEditing} />
      <View style={{ display: editing ? "none" : "flex", gap: 16 }}>
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error.message}
          </Text>
        ) : result.data && routines.data ? (
          <ReminderForm
            botId={botId}
            initial={result.data}
            checks={routines.data.filter((routine) => routine.builtIn)}
            onDone={onDone}
          />
        ) : (
          <ActivityIndicator accessibilityLabel={t`Loading…`} />
        )}
      </View>
    </ScrollView>
  );
}

/** A built-in check's switch: the same on and off as its routine in the bot's Routines. */
function CheckSwitch({ routine }: { routine: Routine }) {
  const toggle = useSave({
    save: (active: boolean, send) => send("routines/update", { routineId: routine.id, active }),
  });
  return (
    <SettingsSwitch
      label={routine.name}
      value={toggle.pending ? !routine.active : routine.active}
      onChange={(on) => toggle.run(on)}
      detail={toggle.error?.message}
    />
  );
}

function ReminderForm({
  botId,
  initial,
  checks,
  onDone,
}: {
  botId: string;
  initial: CoachReminderSettings;
  checks: Routine[];
  onDone: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [draft, setDraft] = useState<CoachReminderChoices>(initial);
  const { followUp, quietHours, foodWindowStart } = draft;
  const save = useSave({
    save: (settings: CoachReminderChoices, send) =>
      send("coach/saveReminders", { botId, settings }),
    onSaved: () => {
      refreshCoachReads();
      onDone();
    },
  });
  return (
    <>
      <SettingsGroup label={t`Coach check-ins`}>
        {checks.map((routine) => (
          <CheckSwitch key={routine.id} routine={routine} />
        ))}
        <CoachTimeRow
          title={t`Meal window starts`}
          value={foodWindowStart}
          onChange={(time) => setDraft({ ...draft, foodWindowStart: time })}
        />
        <SettingsSwitch
          label={t`Follow up after logging`}
          value={followUp}
          onChange={(value) => setDraft({ ...draft, followUp: value })}
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsSwitch
          label={t`Quiet hours`}
          value={Boolean(quietHours)}
          onChange={(on) =>
            setDraft({ ...draft, quietHours: on ? { start: "21:00", end: "08:00" } : null })
          }
        />
        {quietHours ? (
          <CoachTimeRow
            title={t`Quiet hours start`}
            value={quietHours.start}
            onChange={(start) => setDraft({ ...draft, quietHours: { ...quietHours, start } })}
          />
        ) : null}
        {quietHours ? (
          <CoachTimeRow
            title={t`Quiet hours end`}
            value={quietHours.end}
            onChange={(end) => setDraft({ ...draft, quietHours: { ...quietHours, end } })}
          />
        ) : null}
      </SettingsGroup>
      {save.error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {save.error.message}
        </Text>
      ) : null}
      <NativeActionButton
        tone="brand"
        label={t`Save`}
        busy={save.pending}
        onPress={() => save.run(draft)}
      />
    </>
  );
}
