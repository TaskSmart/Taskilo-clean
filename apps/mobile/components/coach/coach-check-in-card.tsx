import { useLingui } from "@lingui/react/macro";
import type { CoachCheckInBlock } from "@rakazo/contracts";
import { coachCalorieAverage, coachTrainingTotals } from "@rakazo/core";
import { useRouter } from "expo-router";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

function weekStart(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10);
}

/** A scheduled check-in: the figures are read fresh for the owner, never stored in the message. */
export function CoachCheckInCard({
  block,
  botId,
  messageId,
}: {
  block: CoachCheckInBlock;
  botId: string;
  messageId: string;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  if (block.check === "shopping")
    return (
      <SettingsGroup>
        <SettingsRow
          title={t`View shopping list`}
          chevron="right"
          onPress={() => router.push({ pathname: "/coach", params: { botId, view: "shopping" } })}
        />
      </SettingsGroup>
    );
  const weekly = block.check === "weekly";
  const day = (date: string) => i18n.date(`${date}T00:00:00`, { month: "short", day: "numeric" });
  return (
    <SettingsGroup>
      <SettingsRow
        title={weekly ? t`Weekly review` : t`Food check-in`}
        detail={weekly ? `${day(weekStart(block.date))} – ${day(block.date)}` : day(block.date)}
      />
      {weekly ? (
        <WeeklyReview botId={botId} date={block.date} />
      ) : (
        <FoodCheckIn block={block} botId={botId} messageId={messageId} />
      )}
    </SettingsGroup>
  );
}

function WeeklyReview({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const week = useScreenQuery(rpcQuery("coach/progress", { botId, through: date }));
  if (week.error) return <SettingsRow title={t`Summary unavailable`} />;
  if (!week.data) return <SettingsRow title={t`Loading…`} />;
  const totals = coachTrainingTotals(week.data);
  const calories = coachCalorieAverage(week.data);
  const marks = [
    calories?.estimated ? t`Includes estimates` : null,
    calories?.partial ? t`Some foods are missing calories.` : null,
  ].filter(Boolean);
  return (
    <>
      <SettingsRow
        title={t`Workouts: ${totals.workouts}`}
        detail={t`Cardio: ${totals.cardioMinutes} min`}
      />
      {calories ? (
        <SettingsRow
          title={t`Average on ${calories.days} logged days`}
          value={t`${calories.estimated ? "≈ " : ""}${calories.kcal} kcal`}
          detail={marks.length ? marks.join(" ") : undefined}
        />
      ) : null}
      <SettingsRow
        title={t`View 7 days`}
        chevron="right"
        onPress={() =>
          router.push({ pathname: "/coach", params: { botId, view: "training", date } })
        }
      />
    </>
  );
}

function FoodCheckIn({
  block,
  botId,
  messageId,
}: {
  block: CoachCheckInBlock;
  botId: string;
  messageId: string;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const today = useScreenQuery(rpcQuery("coach/today", { botId, date: block.date }));
  const skip = useSave({
    save: (_: undefined, send) => send("coach/skipCheckIn", { botId, messageId }),
    onSaved: refreshCoachReads,
  });
  const idea = useSave({
    save: (text: string, send) => send("threads/send", { botId, text }),
  });
  if (block.skipped) return <SettingsRow title={t`Skipped today`} />;
  const logged = today.data?.knownItems ? today.data : null;
  const error = skip.error ?? idea.error;
  return (
    <>
      {logged ? (
        <SettingsRow
          title={t`Logged today`}
          value={t`${logged.includesEstimates ? "≈ " : ""}${Math.round(logged.kcal)} kcal`}
        />
      ) : null}
      <SettingsRow
        title={t`Log food`}
        tinted
        chevron="right"
        onPress={() =>
          router.push({
            pathname: "/coach",
            params: { botId, view: "nutrition", date: block.date, log: "meal" },
          })
        }
      />
      <SettingsRow
        title={t`Get a meal idea`}
        onPress={idea.pending ? undefined : () => idea.run(t`Suggest a meal I could have now.`)}
      />
      <SettingsRow
        title={t`Skip today`}
        onPress={skip.pending ? undefined : () => skip.run(undefined)}
        detail={error?.message}
      />
    </>
  );
}
