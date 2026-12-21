import { useLingui } from "@lingui/react/macro";
import { useCoachActivity } from "@rakazo/chat-ui/hooks";
import type { CoachCustomExercise } from "@rakazo/core";
import { ScrollView } from "react-native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { NativeActionButton } from "../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { CoachNumber } from "./coach-native-fields";

export function NativeCoachActivitySession({
  exercise,
  onCancel,
  onReview,
}: {
  exercise: CoachCustomExercise;
  onCancel: () => void;
  onReview: (seconds: number, reps: number) => void;
}) {
  const { t } = useLingui();
  const target = exercise.cardioTarget ?? { mode: "stopwatch" };
  const session = useCoachActivity(target);
  const { progress } = session;
  const time = `${Math.floor(progress.remaining / 60)}:${String(progress.remaining % 60).padStart(2, "0")}`;
  const ready =
    target.mode === "reps"
      ? Number.isInteger(session.reps) && session.reps > 0 && session.reps <= 500
      : session.elapsed >= 1;
  useScreenHeader({ title: exercise.name, action: { label: t`Cardio`, onPress: onCancel } });
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 12 }}
    >
      {target.mode === "reps" ? (
        <CoachNumber
          label={t`Completed reps (target ${target.reps})`}
          value={session.reps}
          onChange={(reps) => session.setReps(reps ?? 0)}
        />
      ) : (
        <SettingsGroup
          label={
            "round" in progress && progress.round
              ? progress.finished
                ? t`Intervals complete`
                : progress.recovering
                  ? t`Recovery in round ${progress.round}`
                  : t`Work in round ${progress.round}`
              : undefined
          }
        >
          <SettingsRow title={t`Time`} value={time} />
        </SettingsGroup>
      )}
      {target.mode !== "reps" && !progress.finished ? (
        <NativeActionButton
          label={session.running ? t`Pause` : session.elapsed ? t`Resume` : t`Start`}
          tone="brand"
          prominence={ready && !session.running ? "secondary" : "primary"}
          onPress={session.toggle}
        />
      ) : null}
      {ready || target.mode === "reps" ? (
        <NativeActionButton
          label={t`Review activity`}
          tone="brand"
          prominence={session.running ? "secondary" : "primary"}
          disabled={!ready}
          onPress={() => onReview(session.secondsNow(), session.reps)}
        />
      ) : null}
    </ScrollView>
  );
}
