import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { COACH_REST_STEP_SECONDS, coachAdjustRest, coachRestRemaining } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";

/** The running rest between sets, which can be shortened, lengthened or cleared. */
export function CoachRestTimer({
  until,
  pending,
  onChange,
}: {
  until: number;
  pending: boolean;
  onChange: (until: number | undefined) => void;
}) {
  const { t } = useLingui();
  const now = useNow(1000);
  const over = until <= now;
  const step = COACH_REST_STEP_SECONDS;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span role="timer" className="tabular-nums">
        {over ? t`Rest over` : t`Rest ${coachRestRemaining(until, now)}`}
      </span>
      <span className="sr-only" aria-live="polite">
        {over ? t`Rest over` : ""}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={pending || over}
        aria-label={t`Shorten rest by ${step} seconds`}
        onClick={() => onChange(coachAdjustRest(until, Date.now(), -step))}
      >{t`−${step}s`}</Button>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={pending}
        aria-label={t`Lengthen rest by ${step} seconds`}
        onClick={() => onChange(coachAdjustRest(until, Date.now(), step))}
      >{t`+${step}s`}</Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => onChange(undefined)}
      >{t`Clear timer`}</Button>
    </div>
  );
}
