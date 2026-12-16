import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useCoachUnits } from "../../lib/coach/units";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

/** Each exercise's heaviest completed set, linked to the workout it was recorded in. */
export function NativeExerciseRecords({ botId }: { botId: string }) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const router = useRouter();
  const records = useScreenQuery(rpcQuery("coach/exerciseRecords", { botId }));
  const bests = (records.data?.exercises ?? []).filter((record) => record.best);
  if (!bests.length) return null;
  return (
    <SettingsGroup label={t`Personal records`}>
      {bests.map(({ exerciseId, exerciseName, best }) =>
        best ? (
          <SettingsRow
            key={exerciseId}
            title={exerciseName}
            detail={best.date}
            value={t`${shown.weight(best.kg)} × ${best.reps}`}
            chevron="right"
            onPress={() =>
              router.push({ pathname: "/coach", params: { botId, entryId: best.workoutId } })
            }
          />
        ) : null,
      )}
    </SettingsGroup>
  );
}
