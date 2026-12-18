import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { CoachGuidedMove } from "@rakazo/core";
import {
  COACH_COOLDOWN_STEPS,
  COACH_WARMUP_STEPS,
  coachDuration,
  coachGuidedProgress,
  coachGuidedSkip,
} from "@rakazo/core";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useState } from "react";

export function useGuidedMoveNames(): Record<CoachGuidedMove, string> {
  const { t } = useLingui();
  return {
    easy_cardio: t`Easy cardio`,
    leg_swings: t`Leg swings`,
    arm_circles: t`Arm circles`,
    hip_openers: t`Hip openers`,
    bodyweight_squats: t`Bodyweight squats`,
    easy_walk: t`Easy walk`,
    hamstring_stretch: t`Hamstring stretch`,
    quad_stretch: t`Quad stretch`,
    chest_stretch: t`Chest stretch`,
    childs_pose: t`Child's pose`,
  };
}

type Clock = { startedAt: number; pausedAt: number | null; pausedMs: number; skipped: number };

/** A timed warm-up or cool-down, one move at a time. Nothing is saved. */
export function CoachGuidedSession({
  kind,
  onDone,
}: {
  kind: "warmup" | "cooldown";
  onDone: () => void;
}) {
  const { t } = useLingui();
  const names = useGuidedMoveNames();
  const steps = kind === "warmup" ? COACH_WARMUP_STEPS : COACH_COOLDOWN_STEPS;
  const [clock, setClock] = useState<Clock>();
  const running = Boolean(clock && clock.pausedAt === null);
  const now = useNow(running ? 1000 : null);
  const elapsed = clock
    ? ((clock.pausedAt ?? now) - clock.startedAt - clock.pausedMs) / 1000 + clock.skipped
    : 0;
  const progress = coachGuidedProgress(steps, elapsed);
  const step = steps[progress.index];
  const next = steps[progress.index + 1];
  return (
    <section className="grid gap-4 rounded-xl border border-border p-4">
      <SectionHeading variant="label">
        {kind === "warmup" ? t`Warm-up` : t`Cool-down`}
      </SectionHeading>
      {step ? (
        <div className="grid gap-1" role="timer" aria-live="off">
          <span className="text-body-sm text-muted-foreground">
            {t`Step ${progress.index + 1} of ${steps.length}`}
          </span>
          <span className="text-heading3">{names[step.move]}</span>
          <span className="text-heading1 tabular-nums">{coachDuration(progress.remaining)}</span>
          {next ? (
            <span className="text-body text-muted-foreground">{t`Next: ${names[next.move]}`}</span>
          ) : null}
        </div>
      ) : (
        <p className="text-body">{kind === "warmup" ? t`Warm-up done.` : t`Cool-down done.`}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {progress.finished ? (
          <Button onClick={onDone}>{t`Done`}</Button>
        ) : !clock ? (
          <Button
            onClick={() =>
              setClock({ startedAt: Date.now(), pausedAt: null, pausedMs: 0, skipped: 0 })
            }
          >{t`Start`}</Button>
        ) : running ? (
          <Button onClick={() => setClock({ ...clock, pausedAt: Date.now() })}>{t`Pause`}</Button>
        ) : (
          <Button
            onClick={() =>
              setClock({
                ...clock,
                pausedAt: null,
                pausedMs: clock.pausedMs + Date.now() - (clock.pausedAt ?? Date.now()),
              })
            }
          >{t`Resume`}</Button>
        )}
        {!progress.finished ? (
          <Button
            variant="secondary"
            onClick={() => {
              const at = Date.now();
              const base = clock ?? { startedAt: at, pausedAt: at, pausedMs: 0, skipped: 0 };
              setClock({
                ...base,
                skipped: base.skipped + coachGuidedSkip(steps, elapsed) - elapsed,
              });
            }}
          >{t`Next move`}</Button>
        ) : null}
        {!progress.finished ? <Button variant="secondary" onClick={onDone}>{t`End`}</Button> : null}
      </div>
    </section>
  );
}
