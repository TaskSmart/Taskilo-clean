import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { NativeCoachProgressChart } from "../coach-native-progress-chart";

/** Volume per workout, and one exercise's heaviest working load per workout. */
export function CoachNativeWorkoutTrends({ botId }: { botId: string }) {
  const { t } = useLingui();
  const trends = useScreenQuery(rpcQuery("coach/training/workoutTrends", { botId }));
  const [chosen, setChosen] = useState<string>();
  if (trends.isPending) return <ActivityIndicator accessibilityLabel={t`Loading…`} />;
  if (trends.error)
    return (
      <SettingsGroup footer={trends.error.message}>
        <SettingsRow title={t`Could not load workout trends`} />
      </SettingsGroup>
    );
  const { sessions, exercises } = trends.data;
  if (!sessions.length) return null;
  const exercise = exercises.find(({ exerciseId }) => exerciseId === chosen) ?? exercises[0];
  return (
    <>
      {sessions.some(({ volume }) => volume) ? (
        <SettingsGroup label={t`Volume`}>
          <View style={{ padding: 16 }}>
            <NativeCoachProgressChart
              metric="volume"
              points={sessions.map(({ workoutId, date, volume }) => ({
                id: workoutId,
                date,
                value: volume,
              }))}
            />
          </View>
        </SettingsGroup>
      ) : null}
      {exercise ? (
        <SettingsGroup label={t`Strength`}>
          {exercises.length > 1 ? (
            <MenuPicker
              label={t`Exercise`}
              value={exercise.exerciseId}
              choices={exercises.map(({ exerciseId, exerciseName }) => ({
                key: exerciseId,
                label: exerciseName,
              }))}
              onChange={setChosen}
            />
          ) : (
            <SettingsRow title={t`Exercise`} value={exercise.exerciseName} />
          )}
          <View style={{ padding: 16 }}>
            <NativeCoachProgressChart
              metric="kg"
              points={exercise.points.map(({ workoutId, date, kg }) => ({
                id: workoutId,
                date,
                value: kg,
              }))}
            />
          </View>
        </SettingsGroup>
      ) : null}
    </>
  );
}
