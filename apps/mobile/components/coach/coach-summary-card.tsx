import { useLingui } from "@lingui/react/macro";
import type { CoachHealthMetric, CoachSummaryBlock } from "@rakazo/contracts";
import { coachChatReadings, coachMealPreview, coachTrainingTotals } from "@rakazo/core";
import { useRouter } from "expo-router";
import { lazy, Suspense } from "react";
import {
  coachHealthMetricLabel,
  coachHealthSourceLabel,
  coachHealthValueText,
} from "../../lib/coach/health-labels";
import { CoachUnitsProvider, useCoachUnits } from "../../lib/coach/units";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { coachHealthStoreName } from "./coach-health";
import { useDeviceHealth } from "./use-device-health";

const CoachMapCard = lazy(async () => ({
  default: (await import("./location/coach-map-card")).CoachMapCard,
}));

function WaterCard({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const day = useScreenQuery(rpcQuery("coach/today", { botId, date }));
  const logged = day.data?.waterMl;
  const device = useDeviceHealth(
    botId,
    date,
    day.isSuccess && (!logged || !!day.data?.healthSources?.hydration),
    "hydration",
  );
  const local = device.values.find((item) => item.metric === "hydration");
  const total = local?.value ?? logged;
  return (
    <SettingsGroup>
      <SettingsRow title={t`Water`} detail={date} />
      {day.error ? (
        <SettingsRow title={t`Summary unavailable`} />
      ) : day.isPending || device.pending ? (
        <SettingsRow title={t`Loading…`} />
      ) : (
        <>
          <SettingsRow
            title={total ? t`${total} mL` : t`No water logged`}
            detail={
              local
                ? coachHealthStoreName()
                : day.data?.healthSources?.hydration
                  ? t`Imported from ${coachHealthSourceLabel(day.data.healthSources.hydration)}`
                  : device.error
                    ? t`Couldn’t read ${coachHealthStoreName()}. Check access and try again.`
                    : undefined
            }
          />
          <SettingsRow
            title={t`View water`}
            chevron="right"
            onPress={() =>
              router.push({ pathname: "/coach", params: { botId, view: "hydration", date } })
            }
          />
        </>
      )}
    </SettingsGroup>
  );
}

function HealthCard({
  botId,
  date,
  metric,
}: {
  botId: string;
  date: string;
  metric?: CoachHealthMetric;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const shown = useCoachUnits();
  const day = useScreenQuery(rpcQuery("coach/health/day", { botId, date }));
  const daily = useScreenQuery(rpcQuery("coach/today", { botId, date }));
  const device = useDeviceHealth(botId, date, day.isSuccess && daily.isSuccess, metric);
  const store = coachHealthStoreName();
  const rows = daily.data
    ? coachChatReadings(daily.data, day.data?.values ?? [], device.values, metric)
    : [];
  const activity = !metric || metric === "workouts";
  return (
    <SettingsGroup>
      <SettingsRow
        title={t`Health & steps`}
        detail={date}
        chevron="right"
        onPress={() => router.push({ pathname: "/coach", params: { botId, view: "health", date } })}
      />
      {day.error || daily.error ? (
        <SettingsRow title={t`Summary unavailable`} />
      ) : day.isPending || daily.isPending || device.pending ? (
        <SettingsRow title={t`Loading…`} />
      ) : rows.length || activity ? (
        <>
          {activity && (
            <SettingsRow
              title={t`Completed workouts`}
              value={String(daily.data.completedWorkouts)}
            />
          )}
          {activity && daily.data.cardioMinutes > 0 && (
            <SettingsRow title={t`Cardio`} value={t`${daily.data.cardioMinutes} min`} />
          )}
          {!metric && daily.data.knownItems > 0 && (
            <SettingsRow
              title={t`Food calories`}
              value={t`${daily.data.includesEstimates ? "≈ " : ""}${Math.round(daily.data.kcal)} kcal`}
            />
          )}
          {rows.map((item) => (
            <SettingsRow
              key={`${item.metric}:${item.source}`}
              title={
                item.metric === "workouts" ? t`Workout time` : coachHealthMetricLabel(item.metric)
              }
              value={coachHealthValueText(item.metric, item.value, shown)}
              detail={
                item.local
                  ? store
                  : item.source
                    ? t`Imported from ${coachHealthSourceLabel(item.source)}`
                    : undefined
              }
            />
          ))}
        </>
      ) : (
        <SettingsRow
          title={metric ? coachHealthMetricLabel(metric) : t`No readings available`}
          detail={
            device.error
              ? t`Couldn’t read ${store}. Check access and try again.`
              : device.enabled
                ? t`No reading for this day. Check access in ${store}.`
                : t`Choose measurements in Health & steps on your phone.`
          }
        />
      )}
    </SettingsGroup>
  );
}

export function CoachSummaryCard({ block, botId }: { block: CoachSummaryBlock; botId: string }) {
  if (block.view === "map")
    return block.map ? (
      <Suspense>
        <CoachMapCard key={botId} botId={botId} request={block.map} />
      </Suspense>
    ) : null;
  return <RecordCard block={{ ...block, view: block.view }} botId={botId} />;
}
function RecordCard({
  block,
  botId,
}: {
  block: CoachSummaryBlock & { view: Exclude<CoachSummaryBlock["view"], "map"> };
  botId: string;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const { view, date } = block;
  const nutrition = view === "nutrition";
  const daily = useScreenQuery(rpcQuery("coach/today", { botId, date }), { enabled: nutrition });
  const meals = useScreenQuery(
    rpcQuery("coach/entries", { botId, kind: "meal", from: date, through: date }),
    { enabled: nutrition },
  );
  const preview = nutrition && meals.data ? coachMealPreview(meals.data.entries, date) : [];
  const week = useScreenQuery(rpcQuery("coach/progress", { botId, through: date }), {
    enabled: view === "training",
  });
  if (view === "hydration") return <WaterCard botId={botId} date={date} />;
  if (view !== "nutrition" && view !== "training") {
    return (
      <CoachUnitsProvider botId={botId}>
        <HealthCard botId={botId} date={date} metric={view === "health" ? undefined : view} />
      </CoachUnitsProvider>
    );
  }
  const result = nutrition ? daily : week;
  const totals = week.data ? coachTrainingTotals(week.data) : null;
  return (
    <SettingsGroup>
      <SettingsRow title={nutrition ? t`Meals` : t`Training progress`} detail={date} />
      {result.error ? (
        <SettingsRow title={t`Summary unavailable`} />
      ) : result.isPending ? (
        <SettingsRow title={t`Loading…`} />
      ) : nutrition && daily.data ? (
        <>
          {meals.error ? (
            <SettingsRow title={t`Couldn’t load meals`} />
          ) : meals.isPending ? (
            <SettingsRow title={t`Loading…`} />
          ) : (
            preview.map((meal) => (
              <SettingsRow
                key={meal.id}
                title={meal.title}
                value={meal.time}
                detail={meal.detail || undefined}
              />
            ))
          )}
          {daily.data.unreadableMeals ? (
            <SettingsRow title={t`Some meals are unavailable.`} />
          ) : null}
          <SettingsRow
            title={
              daily.data.knownItems
                ? t`${Math.round(daily.data.kcal)} kcal`
                : daily.data.meals || daily.data.unreadableMeals
                  ? t`No calories recorded`
                  : t`No meals logged`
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
        </>
      ) : totals ? (
        <SettingsRow
          title={t`Workouts: ${totals.workouts}`}
          detail={t`Cardio: ${totals.cardioMinutes} min`}
        />
      ) : null}
      {result.isSuccess ? (
        <SettingsRow
          title={
            nutrition
              ? daily.data && daily.data.meals > preview.length
                ? t`View all meals`
                : t`View meals`
              : t`View 7 days`
          }
          chevron="right"
          onPress={() => router.push({ pathname: "/coach", params: { botId, view, date } })}
        />
      ) : null}
    </SettingsGroup>
  );
}
