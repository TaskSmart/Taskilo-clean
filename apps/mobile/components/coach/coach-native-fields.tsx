import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useLingui } from "@lingui/react/macro";
import { coachDate } from "@rakazo/core";
import { useState } from "react";
import type { TextInputProps } from "react-native";
import { Platform, View } from "react-native";
import { SettingsGroup, SettingsInputRow, SettingsRow } from "../settings/settings-group";

export function CoachField({
  label,
  ...props
}: Omit<TextInputProps, "onChange"> & { label: string }) {
  return (
    <SettingsGroup label={label}>
      <SettingsInputRow accessibilityLabel={label} {...props} />
    </SettingsGroup>
  );
}

export function CoachNumber({
  testID,
  label,
  value,
  onChange,
}: {
  testID?: string;
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const [typing, setTyping] = useState<string>();
  return (
    <CoachField
      label={label}
      testID={testID}
      keyboardType="decimal-pad"
      value={typing ?? value?.toString() ?? ""}
      onBlur={() => setTyping(undefined)}
      onChangeText={(text) => {
        if (!/^[0-9]*[,.]?[0-9]*$/.test(text)) return;
        setTyping(text);
        const number = Number(text.replace(",", "."));
        onChange(text.trim() && Number.isFinite(number) ? number : null);
      }}
    />
  );
}

export function CoachDateRow({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (date: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const date = new Date(`${value}T12:00:00`);
  const inline = Platform.OS === "ios";
  if (disabled) return <SettingsRow title={label} value={value} />;
  return (
    <SettingsRow
      title={label}
      value={inline ? undefined : new Intl.DateTimeFormat().format(date)}
      onPress={inline ? undefined : () => setOpen(true)}
      trailing={
        inline || open ? (
          <DateTimePicker
            value={date}
            mode="date"
            presentation={inline ? "inline" : "dialog"}
            display={inline ? "compact" : "default"}
            onDismiss={() => setOpen(false)}
            onValueChange={(_event, updated) => {
              setOpen(false);
              onChange(coachDate(updated));
            }}
          />
        ) : null
      }
    />
  );
}

export function CoachIntervals({
  intervals,
  onChange,
}: {
  intervals: { workSeconds: number; restSeconds: number }[];
  onChange: (intervals: { workSeconds: number; restSeconds: number }[]) => void;
}) {
  const { t } = useLingui();
  return (
    <>
      {intervals.map((interval, index) => {
        const update = (patch: Partial<typeof interval>) =>
          onChange(intervals.map((item, at) => (at === index ? { ...item, ...patch } : item)));
        return (
          <View key={index}>
            <CoachNumber
              label={t`Work (seconds)`}
              value={interval.workSeconds || null}
              onChange={(workSeconds) => update({ workSeconds: workSeconds ?? 0 })}
            />
            <CoachNumber
              label={t`Recovery (seconds)`}
              value={interval.restSeconds}
              onChange={(restSeconds) => update({ restSeconds: restSeconds ?? 0 })}
            />
            <SettingsGroup>
              <SettingsRow
                title={t`Remove interval`}
                onPress={() => onChange(intervals.filter((_, at) => at !== index))}
              />
            </SettingsGroup>
          </View>
        );
      })}
      {intervals.length < 60 ? (
        <SettingsGroup>
          <SettingsRow
            title={t`Add interval`}
            onPress={() => onChange([...intervals, { workSeconds: 0, restSeconds: 0 }])}
          />
        </SettingsGroup>
      ) : null}
    </>
  );
}
