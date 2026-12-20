import { useLingui } from "@lingui/react/macro";
import { shownWeight } from "@rakazo/core";
import { coachDurationText } from "@rakazo/i18n/coach-units";
import { StyleSheet, Text, View } from "react-native";
import { useCoachUnits } from "../../lib/coach/units";
import { useMobileTokens } from "../../lib/native/native";

export function NativeCoachProgressChart({
  points,
  metric,
}: {
  /** `id` tells apart points on the same date, such as two workouts in a day. */
  points: readonly { date: string; value: number | null; id?: string }[];
  metric: "workouts" | "steps" | "kg" | "volume" | "cardio" | "cardioWeek";
}) {
  const { i18n, t } = useLingui();
  const shown = useCoachUnits();
  const tokens = useMobileTokens();
  const format = new Intl.DateTimeFormat(i18n.locale, {
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  });
  const max = Math.max(1, ...points.map(({ value }) => value ?? 0));
  return (
    <View style={styles.chart}>
      {points.map(({ date, value, id }) => {
        const label = format.format(new Date(`${date}T00:00:00Z`));
        const description =
          value === null
            ? t`${label}, no steps recorded`
            : metric === "cardio"
              ? t`${label}, ${coachDurationText(value)}`
              : metric === "cardioWeek"
                ? t`Week of ${label}, ${coachDurationText(value)}`
                : metric === "steps"
                  ? t`${label}, ${value} steps`
                  : metric === "kg"
                    ? t`${label}, ${shown.weight(value)}`
                    : metric === "volume"
                      ? t`${label}, ${Math.round(shownWeight(value, shown.units))} ${shown.weightUnit} volume`
                      : t`${label}, ${value} workouts`;
        return (
          <View accessible accessibilityLabel={description} key={id ?? date} style={styles.column}>
            <View style={styles.barFrame}>
              <View
                style={[
                  styles.bar,
                  {
                    height: value ? (value / max) * 48 : 2,
                    backgroundColor: value ? tokens.foreground : tokens.muted,
                  },
                ]}
              />
            </View>
            <Text style={{ color: tokens.mutedForeground, textAlign: "center" }}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: { flexDirection: "row", gap: 6 },
  column: { flex: 1, alignItems: "stretch", gap: 4 },
  barFrame: { height: 48, justifyContent: "flex-end", alignItems: "center" },
  bar: { borderTopLeftRadius: 4, borderTopRightRadius: 4, width: "80%", maxWidth: 30 },
});
