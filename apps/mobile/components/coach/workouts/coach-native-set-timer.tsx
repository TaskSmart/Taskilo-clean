import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { coachDuration } from "@rakazo/core";
import { useState } from "react";
import { SettingsRow } from "../../settings/settings-group";

/** Times a set: counts down to the target when there is one, and reports the seconds on stop. */
export function CoachNativeSetTimer({
  plannedSeconds,
  disabled,
  onStop,
}: {
  plannedSeconds?: number;
  disabled?: boolean;
  onStop: (seconds: number) => void;
}) {
  const { t } = useLingui();
  const [startedAt, setStartedAt] = useState<number>();
  const now = useNow(startedAt ? 1000 : null);
  if (!startedAt)
    return (
      <SettingsRow
        title={t`Start timer`}
        disabled={disabled}
        onPress={() => setStartedAt(Date.now())}
      />
    );
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const shown = plannedSeconds ? plannedSeconds - elapsed : elapsed;
  return (
    <SettingsRow
      title={t`Stop timer`}
      prominent
      value={shown < 0 ? `+${coachDuration(-shown)}` : coachDuration(shown)}
      onPress={() => {
        setStartedAt(undefined);
        onStop(Math.max(1, Math.min(3600, elapsed)));
      }}
    />
  );
}
