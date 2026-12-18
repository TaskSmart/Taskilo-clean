import { useLingui } from "@lingui/react/macro";
import { coachTrendChange } from "@rakazo/core";
import { useState } from "react";
import { ActivityIndicator, Text } from "react-native";
import {
  coachHealthSourceLabel,
  coachMeasurementLabel,
  coachMeasurementText,
} from "../../lib/coach/health-labels";
import { useCoachUnits } from "../../lib/coach/units";
import { useMobileTokens } from "../../lib/native/native";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { NativeSegmentedControl } from "../native/native-segmented-control";
import { SettingsFooter, SettingsGroup, SettingsRow } from "../settings/settings-group";

type Range = "30" | "90" | "365";

/**
 * The Check-ins page's trends: each body measurement's latest value and its change over the range,
 * from typed and imported check-ins. A value that came from a phone says which one.
 */
export function NativeCoachMeasurementTrends({
  botId,
  through,
}: {
  botId: string;
  through: string;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const tokens = useMobileTokens();
  const [range, setRange] = useState<Range>("90");
  const trends = useScreenQuery(
    rpcQuery("coach/health/trends", { botId, through, days: Number(range) as 30 | 90 | 365 }),
  );
  return (
    <>
      <NativeSegmentedControl
        accessibilityLabel={t`Trend range`}
        value={range}
        onChange={setRange}
        options={[
          { value: "30", label: t`30 days` },
          { value: "90", label: t`90 days` },
          { value: "365", label: t`1 year` },
        ]}
      />
      {trends.error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {trends.error.message}
        </Text>
      ) : !trends.data ? (
        <ActivityIndicator accessibilityLabel={t`Loading…`} />
      ) : !trends.data.measurements.length ? (
        <SettingsFooter>{t`No measurements in this range.`}</SettingsFooter>
      ) : (
        <SettingsGroup label={t`Measurement trends`}>
          {trends.data.measurements.map(({ measurement, points }) => {
            const trend = coachTrendChange(points);
            if (!trend) return null;
            const { latest, change } = trend;
            const since =
              change === null
                ? latest.date
                : t`${coachMeasurementText(measurement, change, shown, true)} since ${points[0]!.date}`;
            return (
              <SettingsRow
                key={measurement}
                title={coachMeasurementLabel(measurement)}
                detail={
                  latest.source ? t`${since}, from ${coachHealthSourceLabel(latest.source)}` : since
                }
                value={coachMeasurementText(measurement, latest.value, shown)}
              />
            );
          })}
        </SettingsGroup>
      )}
    </>
  );
}
