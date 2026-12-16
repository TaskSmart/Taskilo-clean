import { useLingui } from "@lingui/react/macro";
import type { CoachSummaryBlock } from "@rakazo/contracts";
import { coachTrainingTotals } from "@rakazo/core";
import { useRouter } from "expo-router";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

export function CoachSummaryCard({ block, botId }: { block: CoachSummaryBlock; botId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const { view, date } = block;
  const nutrition = view === "nutrition";
  const daily = useScreenQuery(rpcQuery("coach/today", { botId, date }), { enabled: nutrition });
  const week = useScreenQuery(rpcQuery("coach/progress", { botId, through: date }), {
    enabled: !nutrition,
  });
  const result = nutrition ? daily : week;
  const totals = week.data ? coachTrainingTotals(week.data) : null;
  return (
    <SettingsGroup>
      <SettingsRow title={nutrition ? t`Logged calories` : t`Training progress`} detail={date} />
      {result.error ? (
        <SettingsRow title={t`Summary unavailable`} />
      ) : result.isPending ? (
        <SettingsRow title={t`Loading…`} />
      ) : nutrition && daily.data ? (
        <SettingsRow
          title={
            daily.data.knownItems ? t`${Math.round(daily.data.kcal)} kcal` : t`No calories recorded`
          }
          detail={
            [
              daily.data.includesEstimates && t`Includes estimates.`,
              daily.data.unknownItems > 0 && t`Some foods are missing calories.`,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
        />
      ) : totals ? (
        <SettingsRow
          title={t`Workouts: ${totals.workouts}`}
          detail={t`Cardio: ${totals.cardioMinutes} min`}
        />
      ) : null}
      {result.isSuccess ? (
        <SettingsRow
          title={nutrition ? t`View meals` : t`View 7 days`}
          chevron="right"
          onPress={() => router.push({ pathname: "/coach", params: { botId, view, date } })}
        />
      ) : null}
    </SettingsGroup>
  );
}
