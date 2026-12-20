import { useLingui } from "@lingui/react/macro";
import { coachDate, coachDiaryWeek, coachNutritionReport } from "@rakazo/core";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMobileTokens } from "../../../lib/native/native";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeSymbol } from "../../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

type Props = { botId: string; date: string; onDate: (date: string) => void };

export function NativeCoachWeek({ botId, date, onDate }: Props) {
  const { t, i18n } = useLingui();
  const [show, setShow] = useState(false);
  const week = coachDiaryWeek(date, i18n.locale);
  const today = coachDate();
  const tokens = useMobileTokens();
  function arrow(next: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={next ? t`Next week` : t`Previous week`}
        style={{ minHeight: 48, width: 30, alignItems: "center", justifyContent: "center" }}
        onPress={() => onDate(next ? week.next : week.previous)}
      >
        <NativeSymbol
          ios={next ? "chevron.right" : "chevron.left"}
          android={next ? "chevron-forward" : "chevron-back"}
          size={17}
          color={tokens.foreground}
        />
      </Pressable>
    );
  }
  return (
    <SettingsGroup>
      <View style={{ flexDirection: "row", alignItems: "center", paddingVertical: 6 }}>
        {arrow(false)}
        {week.days.map((d) => {
          const selected = date === d.date;
          const color = selected ? tokens.background : tokens.foreground;
          return (
            <Pressable
              key={d.date}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={d.full}
              onPress={() => onDate(d.date)}
              style={{
                flex: 1,
                minHeight: 50,
                gap: 2,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 13,
                backgroundColor: selected ? tokens.foreground : undefined,
              }}
            >
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ color, fontSize: 12 }}>
                {d.label}
              </Text>
              <Text style={{ color, fontWeight: "600", fontSize: 16 }}>{d.number}</Text>
            </Pressable>
          );
        })}
        {arrow(true)}
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 15,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Weekly report`}
          testID="coach-weekly-report"
          accessibilityState={{ expanded: show }}
          onPress={() => setShow(!show)}
          style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Text style={{ color: tokens.foreground, fontSize: 15 }}>{t`Weekly report`}</Text>
          <NativeSymbol
            ios={show ? "chevron.up" : "chevron.down"}
            android={show ? "chevron-up" : "chevron-down"}
            size={13}
            color={tokens.foreground}
          />
        </Pressable>
        {today !== date ? (
          <Pressable
            accessibilityRole="button"
            style={{ minHeight: 44, justifyContent: "center" }}
            onPress={() => onDate(today)}
          >
            <Text
              style={{ color: tokens.foreground, fontWeight: "600", fontSize: 15 }}
            >{t`Today`}</Text>
          </Pressable>
        ) : null}
      </View>
      {show ? <Report botId={botId} through={week.through} /> : null}
    </SettingsGroup>
  );
}
function Report({ botId, through }: { botId: string; through: string }) {
  const { t } = useLingui();
  const { data, error } = useScreenQuery(rpcQuery("coach/progress", { botId, through, days: 7 }));
  if (error) return <SettingsRow title={t`Weekly report unavailable`} />;
  if (!data) return <SettingsRow title={t`Loading…`} />;
  const report = coachNutritionReport(data.days);
  const rows = [
    [t`Food calories`, report.kcal, "kcal"],
    [t`Protein`, report.protein, "g"],
    [t`Carbs`, report.carbs, "g"],
    [t`Fat`, report.fat, "g"],
    [t`Water`, report.water, "ml"],
  ] as const;
  const notes = [
    report.estimated ? t`Includes estimates.` : null,
    report.partial ? t`Some values are missing.` : null,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      {rows.map(([title, metric, unit]) => (
        <SettingsRow
          key={title}
          title={title}
          value={metric.total === null ? "—" : metric.total + " " + unit}
          detail={
            metric.average === null
              ? undefined
              : t`Daily average ${metric.average} ${unit}. ${metric.days}/7 days logged`
          }
        />
      ))}
      {notes ? <SettingsRow title={notes} /> : null}
    </>
  );
}
