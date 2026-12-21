import type { CoachHealthMetric, RpcOutput } from "@rakazo/contracts";
import { coachHealthRecords, coachHealthValues } from "@rakazo/core";
import { selectedSpaceId } from "../../lib/api/api";
import { coachDeviceScope, coachOwnerKey } from "../../lib/coach/device-seal";
import { loadCoachHealthConsent } from "../../lib/coach/health-consent";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { accountQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { coachHealthMetrics, coachHealthSource, readCoachHealth } from "./coach-health";

export function consentQuery(botId: string) {
  const scope = JSON.stringify([selectedSpaceId(), botId]);
  return accountQuery(`coach-health-consent:${scope}`, async () => {
    const owner = await coachOwnerKey(await coachDeviceScope(), botId);
    return { owner, consent: await loadCoachHealthConsent(owner) };
  });
}

/** The phone answers locally. Only an explicit import saves readings to the account. */
export function useDeviceHealth(
  botId: string,
  date: string,
  enabled: boolean,
  metric?: CoachHealthMetric | readonly CoachHealthMetric[],
) {
  const source = coachHealthSource();
  const foreground = useAppForeground();
  const active = enabled && foreground && !!source && !!date;
  const choices = useScreenQuery(consentQuery(botId), { enabled: active });
  const owner = choices.data?.owner;
  const metrics = coachHealthMetrics().filter(
    (item) =>
      (!metric || (typeof metric === "string" ? item === metric : metric.includes(item))) &&
      choices.data?.consent.metrics.includes(item),
  );
  const allowed = active && !!owner && !choices.error && metrics.length > 0;
  const name = JSON.stringify([owner, source, date, metrics]);
  const local = useScreenQuery(
    {
      ...accountQuery(`coach-device-health:${name}`, async () => {
        if (!owner || !source) return [];
        const stillAllowed = async () => {
          const consent = await loadCoachHealthConsent(owner);
          return metrics.every((item) => consent.metrics.includes(item));
        };
        if (!(await stillAllowed())) return [];
        const { readings } = await readCoachHealth(metrics, date);
        if (!(await stillAllowed())) return [];
        return coachHealthValues(coachHealthRecords(readings, source, date, new Set(metrics)));
      }),
      gcTime: 0,
    },
    { enabled: allowed },
  );
  const values = allowed && !local.error ? (local.data ?? []) : [];
  return {
    values,
    pending: active && (choices.isPending || (allowed && local.isPending)),
    error: active && (choices.error || (allowed && local.error)),
    enabled: allowed,
  };
}

// Keep a manually corrected water or sleep entry ahead of a device total.
export function useCoachDayReadings(
  botId: string,
  date: string,
  day: RpcOutput<"coach/today"> | undefined,
  enabled: boolean,
) {
  const { values } = useDeviceHealth(botId, date, enabled, ["steps", "hydration", "sleep"]);
  if (!day || !values.length) return day;
  const result = { ...day };
  for (const { metric, value } of values) {
    if (metric === "steps") result.steps = value;
    if (metric === "hydration" && (!day.waterMl || day.healthSources?.hydration))
      result.waterMl = value;
    if (metric === "sleep" && (day.sleepMinutes == null || day.healthSources?.sleep))
      result.sleepMinutes = value;
  }
  return result;
}
