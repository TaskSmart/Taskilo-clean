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
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import { Text, View } from "react-native";
import { useMobileTokens } from "../../../lib/native/native";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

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
export function CoachNativeGuidedSession({
  kind,
  onDone,
}: {
  kind: "warmup" | "cooldown";
  onDone: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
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
    <SettingsGroup
      label={kind === "warmup" ? t`Warm-up` : t`Cool-down`}
      footer={next ? t`Next: ${names[next.move]}` : undefined}
    >
      {step ? (
        <View
          accessible
          accessibilityRole="timer"
          accessibilityLabel={t`${names[step.move]}, ${coachDuration(progress.remaining)} left`}
          style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 4 }}
        >
          <Text style={[typeScale.secondary, { color: tokens.mutedForeground }]}>
            {t`Step ${progress.index + 1} of ${steps.length}`}
          </Text>
          <Text style={[typeScale.headline, { color: tokens.foreground }]}>{names[step.move]}</Text>
          <Text
            style={[typeScale.title, { color: tokens.foreground, fontVariant: ["tabular-nums"] }]}
          >
            {coachDuration(progress.remaining)}
          </Text>
        </View>
      ) : (
        <SettingsRow title={kind === "warmup" ? t`Warm-up done` : t`Cool-down done`} />
      )}
      {progress.finished ? (
        <SettingsRow title={t`Done`} prominent onPress={onDone} />
      ) : !clock ? (
        <SettingsRow
          title={t`Start`}
          prominent
          onPress={() =>
            setClock({ startedAt: Date.now(), pausedAt: null, pausedMs: 0, skipped: 0 })
          }
        />
      ) : running ? (
        <SettingsRow
          title={t`Pause`}
          prominent
          onPress={() => setClock({ ...clock, pausedAt: Date.now() })}
        />
      ) : (
        <SettingsRow
          title={t`Resume`}
          prominent
          onPress={() =>
            setClock({
              ...clock,
              pausedAt: null,
              pausedMs: clock.pausedMs + Date.now() - (clock.pausedAt ?? Date.now()),
            })
          }
        />
      )}
      {!progress.finished ? (
        <SettingsRow
          title={t`Next move`}
          onPress={() => {
            const at = Date.now();
            const base = clock ?? { startedAt: at, pausedAt: at, pausedMs: 0, skipped: 0 };
            setClock({
              ...base,
              skipped: base.skipped + coachGuidedSkip(steps, elapsed) - elapsed,
            });
          }}
        />
      ) : null}
      {!progress.finished ? <SettingsRow title={t`End`} onPress={onDone} /> : null}
    </SettingsGroup>
  );
}
