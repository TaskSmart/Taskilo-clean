import type { CoachHealthMetric } from "@rakazo/contracts";
import { CoachHealthMetric as Metric } from "@rakazo/contracts";
import * as SecureStore from "expo-secure-store";

/**
 * What this phone may import into one Coach: the metrics the user turned on here, and those the
 * phone's health store refused at the last request or import. Consent belongs to the phone, so it
 * is kept on it and never synced.
 */
export type CoachHealthConsent = {
  metrics: CoachHealthMetric[];
  denied: CoachHealthMetric[];
};

const none: CoachHealthConsent = { metrics: [], denied: [] };

// A bot id alone does not identify the account or server that was granted access.
function key(owner: string) {
  return `coach-health.v2.${owner}`;
}

function metrics(value: unknown) {
  return Array.isArray(value)
    ? [...new Set(value.flatMap((metric) => Metric.safeParse(metric).data ?? []))]
    : [];
}

/** Reads the stored choices; anything unreadable counts as nothing turned on. */
export function parseCoachHealthConsent(stored: string | null): CoachHealthConsent {
  if (!stored) return none;
  try {
    const value = JSON.parse(stored) as Record<string, unknown>;
    const on = metrics(value.metrics);
    return { metrics: on, denied: metrics(value.denied).filter((metric) => on.includes(metric)) };
  } catch {
    return none;
  }
}

export async function loadCoachHealthConsent(owner: string) {
  return parseCoachHealthConsent(await SecureStore.getItemAsync(key(owner)));
}

export async function saveCoachHealthConsent(owner: string, consent: CoachHealthConsent) {
  await SecureStore.setItemAsync(key(owner), JSON.stringify(consent), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

/**
 * The choices after a switch: turning a metric off forgets that it was refused; turning it on
 * keeps the switch on even when the phone refuses, so the row can say access is off there.
 */
export function withCoachHealthMetric(
  consent: CoachHealthConsent,
  metric: CoachHealthMetric,
  on: boolean,
  refused: boolean,
): CoachHealthConsent {
  const others = (list: CoachHealthMetric[]) => list.filter((item) => item !== metric);
  return on
    ? {
        metrics: [...others(consent.metrics), metric],
        denied: refused ? [...others(consent.denied), metric] : others(consent.denied),
      }
    : { metrics: others(consent.metrics), denied: others(consent.denied) };
}

/** The choices after an import: what the phone refused now replaces what it refused before. */
export function withCoachHealthDenied(
  consent: CoachHealthConsent,
  denied: readonly CoachHealthMetric[],
): CoachHealthConsent {
  return { ...consent, denied: consent.metrics.filter((metric) => denied.includes(metric)) };
}
