import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useState } from "react";
import { Platform } from "react-native";
import { SettingsRow } from "../../settings/settings-group";

export function CoachTimeRow({
  title,
  value,
  onChange,
}: {
  title: string;
  value: string;
  onChange: (time: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hours, minutes] = value.split(":").map(Number);
  const date = new Date(2024, 0, 15, hours, minutes);
  const inline = Platform.OS === "ios";
  const picker =
    inline || open ? (
      <DateTimePicker
        value={date}
        mode="time"
        presentation={inline ? "inline" : "dialog"}
        display={inline ? "compact" : "default"}
        onDismiss={() => setOpen(false)}
        onValueChange={(_event, updated) => {
          setOpen(false);
          const pad = (part: number) => String(part).padStart(2, "0");
          onChange(`${pad(updated.getHours())}:${pad(updated.getMinutes())}`);
        }}
      />
    ) : null;
  return (
    <SettingsRow
      title={title}
      value={
        inline
          ? undefined
          : new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "numeric" }).format(date)
      }
      onPress={inline ? undefined : () => setOpen(true)}
      trailing={picker}
    />
  );
}
