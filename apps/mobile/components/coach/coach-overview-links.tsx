import { useLingui } from "@lingui/react/macro";
import type { CoachKind } from "@rakazo/contracts";
import { useCoachKindNames } from "../../lib/coach/kind-names";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

export function CoachOverviewLinks({
  choose,
  onProgress,
  onPreferences,
  onImport,
  onReminders,
}: {
  choose: (kind: CoachKind) => void;
  onProgress: () => void;
  onPreferences: () => void;
  onImport: () => void;
  onReminders: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const names = useCoachKindNames();
  return (
    <>
      <SettingsGroup label={t`Training`}>
        <SettingsRow
          title={t`Progress`}
          chevron="right"
          leading={
            <NativeSymbol
              ios="chart.line.uptrend.xyaxis"
              android="trending-up-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={onProgress}
        />
        <SettingsRow
          title={names.exercise}
          chevron="right"
          leading={
            <NativeSymbol ios="dumbbell" android="barbell-outline" color={tokens.mutedForeground} />
          }
          onPress={() => choose("exercise")}
        />
        <SettingsRow
          title={names.run_session}
          chevron="right"
          leading={
            <NativeSymbol
              ios="calendar"
              android="calendar-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={() => choose("run_session")}
        />
      </SettingsGroup>
      <SettingsGroup label={t`Wellness`}>
        <SettingsRow
          title={names.check_in}
          chevron="right"
          leading={
            <NativeSymbol
              ios="heart.text.square"
              android="pulse-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={() => choose("check_in")}
        />
        <SettingsRow
          title={names.recovery}
          chevron="right"
          leading={
            <NativeSymbol
              ios="battery.75percent"
              android="battery-half-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={() => choose("recovery")}
        />
      </SettingsGroup>
      <SettingsGroup label={t`Settings`}>
        <SettingsRow
          title={t`Reminders`}
          chevron="right"
          leading={
            <NativeSymbol
              ios="bell"
              android="notifications-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={onReminders}
        />
        <SettingsRow
          title={t`Coach preferences`}
          chevron="right"
          leading={
            <NativeSymbol
              ios="slider.horizontal.3"
              android="options-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={onPreferences}
        />
        <SettingsRow
          title={t`Import history`}
          chevron="right"
          leading={
            <NativeSymbol
              ios="square.and.arrow.down"
              android="download-outline"
              color={tokens.mutedForeground}
            />
          }
          onPress={onImport}
        />
      </SettingsGroup>
    </>
  );
}
