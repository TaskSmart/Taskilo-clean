import { useLingui } from "@lingui/react/macro";
import type { CoachRunManualCardio, CoachRunRecord } from "@rakazo/contracts";
import { newClientId } from "@rakazo/core";
import { useState } from "react";
import { ActivityIndicator, Alert, ScrollView } from "react-native";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { useCoachUnits } from "../../../lib/coach/units";
import { useScreenHeader } from "../../../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeSegmentedControl } from "../../native/native-segmented-control";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachDateRow, CoachField, CoachNumber } from "../coach-native-fields";

type Done = { cardioId: string } | { cardio: CoachRunManualCardio };

/** Completes a planned run with cardio already logged, or with one entered here. */
export function CoachNativeRunComplete({
  botId,
  run,
  onDone,
}: {
  botId: string;
  run: CoachRunRecord;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const [source, setSource] = useState<"logged" | "manual">("logged");
  const [cursor, setCursor] = useState<string>();
  const [manual, setManual] = useState<CoachRunManualCardio>(() => ({
    id: newClientId(),
    date: run.date,
    minutes: run.entry.minutes ?? 0,
    kilometers: run.entry.kilometers,
    effort: null,
    notes: "",
  }));
  const cardio = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "cardio", cursor }), {
    enabled: source === "logged",
  });
  const complete = useSave({
    save: (done: Done, send) =>
      send("coach/training/completeRun", {
        botId,
        id: run.id,
        expectedRevision: run.revision,
        done,
      }),
    onSaved: () => {
      refreshCoachReads();
      onDone();
    },
    closesScreen: true,
  });
  const change = (patch: Partial<CoachRunManualCardio>) =>
    setManual((now) => ({ ...now, ...patch }));
  useScreenHeader({
    title: t`Complete run`,
    action:
      source === "manual"
        ? {
            label: t`Save`,
            busy: complete.pending,
            disabled: !(manual.minutes > 0),
            onPress: () => complete.run({ cardio: manual }),
          }
        : null,
  });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      <NativeSegmentedControl
        accessibilityLabel={t`How the run was logged`}
        value={source}
        disabled={complete.pending}
        onChange={setSource}
        options={[
          { value: "logged", label: t`Logged cardio` },
          { value: "manual", label: t`Enter by hand` },
        ]}
      />
      {source === "logged" ? (
        <SettingsGroup footer={complete.error?.message ?? cardio.error?.message}>
          {cardio.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
          {cardio.data && !cardio.data.entries.length ? (
            <SettingsRow title={t`No cardio logged yet`} />
          ) : null}
          {cardio.data?.entries.map(({ id, date, entry }) =>
            entry.kind === "cardio" ? (
              <SettingsRow
                key={id}
                title={entry.name}
                detail={
                  entry.kilometers
                    ? t`${Math.round(entry.minutes)} min\n${shown.distance(entry.kilometers)}`
                    : t`${Math.round(entry.minutes)} min`
                }
                value={date}
                disabled={complete.pending}
                onPress={() =>
                  Alert.alert(t`Complete with this cardio?`, entry.name, [
                    { text: t`Cancel`, style: "cancel" },
                    {
                      text: t`Complete run`,
                      onPress: () => complete.run({ cardioId: id }),
                    },
                  ])
                }
              />
            ) : null,
          )}
          {cursor ? (
            <SettingsRow title={t`Latest cardio`} onPress={() => setCursor(undefined)} />
          ) : null}
          {cardio.data?.cursor ? (
            <SettingsRow
              title={t`Older cardio`}
              onPress={() => setCursor(cardio.data?.cursor ?? undefined)}
            />
          ) : null}
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup footer={complete.error?.message}>
            <CoachDateRow
              label={t`Date`}
              value={manual.date}
              disabled={complete.pending}
              onChange={(date) => change({ date })}
            />
          </SettingsGroup>
          <CoachNumber
            label={t`Time (minutes)`}
            value={manual.minutes || null}
            onChange={(minutes) => change({ minutes: minutes ?? 0 })}
          />
          <CoachNumber
            label={t`Distance (${shown.distanceUnit})`}
            value={manual.kilometers === null ? null : shown.distanceField(manual.kilometers)}
            onChange={(distance) => change({ kilometers: shown.storeDistance(distance || null) })}
          />
          <CoachNumber
            label={t`Effort (1 to 10)`}
            value={manual.effort}
            onChange={(effort) =>
              change({ effort: effort ? Math.min(10, Math.max(1, Math.round(effort))) : null })
            }
          />
          <CoachField
            label={t`Notes`}
            value={manual.notes}
            multiline
            maxLength={2000}
            editable={!complete.pending}
            onChangeText={(notes) => change({ notes })}
          />
        </>
      )}
    </ScrollView>
  );
}
