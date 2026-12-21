import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { coachDuration } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";

/** Times a set: counts down to the target when there is one, and reports the seconds on stop. */
export function CoachSetTimer({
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
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={() => setStartedAt(Date.now())}
      >
        {t`Start timer`}
      </Button>
    );
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const shown = plannedSeconds ? plannedSeconds - elapsed : elapsed;
  return (
    <div className="flex items-center gap-2">
      <span role="timer" className={shown < 0 ? "tabular-nums text-success" : "tabular-nums"}>
        {shown < 0 ? `+${coachDuration(-shown)}` : coachDuration(shown)}
      </span>
      <Button
        size="sm"
        onClick={() => {
          setStartedAt(undefined);
          onStop(Math.max(1, Math.min(3600, elapsed)));
        }}
      >{t`Stop`}</Button>
    </div>
  );
}
