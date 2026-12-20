import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachHealthMetric } from "@rakazo/contracts";
import { useRef, useState } from "react";
import { Alert, Text } from "react-native";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import type { CoachHealthConsent } from "../../lib/coach/health-consent";
import {
  loadCoachHealthConsent,
  saveCoachHealthConsent,
  withCoachHealthDenied,
  withCoachHealthMetric,
} from "../../lib/coach/health-consent";
import {
  coachHealthMetricLabel,
  coachHealthSourceLabel,
  coachHealthValueText,
} from "../../lib/coach/health-labels";
import { coachHealthEmpty } from "../../lib/coach/health-readings";
import { useCoachUnits } from "../../lib/coach/units";
import { useMobileTokens } from "../../lib/native/native";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import {
  SettingsFooter,
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from "../settings/settings-group";
import {
  coachHealthMetrics,
  coachHealthSource,
  coachHealthStoreName,
  readCoachHealth,
  requestCoachHealth,
} from "./coach-health";
import { consentQuery, useDeviceHealth } from "./use-device-health";

/**
 * The Health & steps page's device section: one switch per metric this phone can supply, the
 * import for the chosen day, and what was imported that day from every phone.
 */
export function NativeCoachHealth({ botId, date }: { botId: string; date: string }) {
  const source = coachHealthSource();
  const day = useScreenQuery(rpcQuery("coach/health/day", { botId, date }));
  return (
    <>
      {source ? <HealthImport botId={botId} date={date} /> : null}
      <ImportedValues values={day.data?.values ?? []} date={date} />
    </>
  );
}

function HealthImport({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const source = coachHealthSource()!;
  const store = coachHealthStoreName();
  const read = consentQuery(botId);
  const shown = useCoachUnits();
  const device = useDeviceHealth(botId, date, true);
  const saved = useScreenQuery(read).data;
  const consent = saved?.consent;
  const dayKey = rpcQuery("coach/health/day", { botId, date }).queryKey;
  const remember = async (next: CoachHealthConsent) => {
    await saveCoachHealthConsent(saved!.owner, next);
    // The read that ran when the system sheet closed never shows what this replaces.
    await queryClient.cancelQueries({ queryKey: read.queryKey });
    queryClient.setQueryData(read.queryKey, { owner: saved!.owner, consent: next });
  };
  const choicesVersion = useRef(0);
  const toggle = useSave({
    save: async ({ metric, on }: { metric: CoachHealthMetric; on: boolean }) => {
      choicesVersion.current++;
      const refused = on && (await requestCoachHealth([metric])).includes(metric);
      const next = withCoachHealthMetric(consent!, metric, on, refused);
      await remember(next);
      return next;
    },
    onSaved: (_, { metric, on }) => {
      if (!on) offerDeletion(metric);
    },
  });
  const forget = useSave({
    save: (metric: CoachHealthMetric, send) =>
      send("coach/health/forget", { botId, source, metric }),
    stale: [dayKey],
    onSaved: () => refreshCoachReads(),
  });
  const [imported, setImported] = useState<{ matched: number; empty: CoachHealthMetric[] }>();
  const importDay = useSave({
    save: async (metrics: CoachHealthMetric[], send) => {
      const version = choicesVersion.current;
      const { readings, denied } = await readCoachHealth(metrics, date);
      // The owner may have switched a measurement off while the phone was reading it.
      const allowed = await loadCoachHealthConsent(saved!.owner);
      if (
        version !== choicesVersion.current ||
        metrics.some((metric) => !allowed.metrics.includes(metric))
      ) {
        throw new Error(t`Health access changed. Import again.`);
      }
      const result = await send("coach/health/import", { botId, source, date, readings });
      const latest = await loadCoachHealthConsent(saved!.owner);
      if (
        version === choicesVersion.current &&
        metrics.every((metric) => latest.metrics.includes(metric))
      ) {
        await remember(withCoachHealthDenied(latest, denied));
      }
      return { ...result, empty: coachHealthEmpty(readings) };
    },
    stale: [dayKey],
    onSaved: (result) => {
      setImported(result);
      refreshCoachReads();
    },
  });
  if (!consent) return null;
  const metrics = coachHealthMetrics().filter((metric) => consent.metrics.includes(metric));
  function offerDeletion(metric: CoachHealthMetric) {
    Alert.alert(
      t`Delete imported ${coachHealthMetricLabel(metric).toLocaleLowerCase()}?`,
      t`Values already imported from this phone stay in Coach unless you delete them.`,
      [
        { text: t`Keep`, style: "cancel" },
        { text: t`Delete`, style: "destructive", onPress: () => forget.run(metric) },
      ],
    );
  }
  const notes =
    importDay.pending || importDay.error || !imported
      ? []
      : [
          imported.empty.length
            ? t`No readings available for ${imported.empty.map(coachHealthMetricLabel).join(", ")}. Check access in ${store}.`
            : null,
          imported.matched
            ? t`${plural(imported.matched, { one: "# workout was already logged.", other: "# workouts were already logged." })}`
            : null,
        ].filter((note) => note !== null);
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          title={importDay.pending ? t`Importing…` : t`Import from ${store}`}
          detail={t`Save readings for ${date} to your account`}
          disabled={importDay.pending || toggle.pending || forget.pending || !metrics.length}
          // Refused metrics are asked about too, so access changed in system settings shows here.
          onPress={() => importDay.run(metrics)}
        />
      </SettingsGroup>
      {importDay.error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {importDay.error.message}
        </Text>
      ) : notes.length ? (
        <SettingsFooter>{notes.join(" ")}</SettingsFooter>
      ) : null}
      <SettingsGroup label={t`Measurements`}>
        {coachHealthMetrics().map((metric) => {
          const reading = device.values.find((item) => item.metric === metric);
          return (
            <SettingsSwitch
              key={metric}
              label={coachHealthMetricLabel(metric)}
              detail={
                reading
                  ? coachHealthValueText(metric, reading.value, shown)
                  : consent.denied.includes(metric)
                    ? t`Not allowed in ${store}`
                    : undefined
              }
              value={
                toggle.pending && toggle.input?.metric === metric
                  ? toggle.input.on
                  : consent.metrics.includes(metric)
              }
              disabled={toggle.pending}
              onChange={(on) => toggle.run({ metric, on })}
            />
          );
        })}
      </SettingsGroup>
      {device.error ? (
        <SettingsFooter>{t`Couldn’t read ${store}. Check access and try again.`}</SettingsFooter>
      ) : device.enabled && !device.pending && !device.values.length && !notes.length ? (
        <SettingsFooter>{t`No readings available for this day. Check access in ${store}.`}</SettingsFooter>
      ) : null}
      {forget.error ? <SettingsFooter>{forget.error.message}</SettingsFooter> : null}
      {toggle.error ? <SettingsFooter>{toggle.error.message}</SettingsFooter> : null}
    </>
  );
}

function ImportedValues({
  values,
  date,
}: {
  values: { metric: CoachHealthMetric; source: "ios" | "android"; value: number }[];
  date: string;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  if (!values.length) return null;
  return (
    <SettingsGroup label={t`Imported ${date}`}>
      {values.map(({ metric, source, value }) => (
        <SettingsRow
          key={`${metric}:${source}`}
          title={coachHealthMetricLabel(metric)}
          detail={coachHealthSourceLabel(source)}
          value={coachHealthValueText(metric, value, shown)}
        />
      ))}
    </SettingsGroup>
  );
}
