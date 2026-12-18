import type { CoachDeviceSource, CoachHealthMetric } from "@rakazo/contracts";
import { COACH_HEALTH_METRICS } from "@rakazo/contracts";
import { coachSleepWindow } from "@rakazo/core";
import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";
import { coachHealthActivityName } from "../../lib/coach/health-labels";
import type { NativeHealthDay } from "../../lib/coach/health-readings";
import { coachHealthReadings } from "../../lib/coach/health-readings";

type CoachHealthModule = {
  requestAccess(metrics: CoachHealthMetric[]): Promise<string[]>;
  read(
    metrics: CoachHealthMetric[],
    fromMs: number,
    untilMs: number,
    sleepFromMs: number,
    sleepUntilMs: number,
  ): Promise<NativeHealthDay>;
};

function health() {
  return requireOptionalNativeModule<CoachHealthModule>("TaskiloCoachHealth");
}

/** The phone platform this app reads health data on, or null where there is no health store. */
export function coachHealthSource(): CoachDeviceSource | null {
  const supported =
    Platform.OS === "ios" || (Platform.OS === "android" && Number(Platform.Version) >= 28);
  return supported && health() ? (Platform.OS as CoachDeviceSource) : null;
}

export function coachHealthAvailable() {
  return coachHealthSource() !== null;
}

/** The metrics this phone's health store can supply, in the order Coach offers them. */
export function coachHealthMetrics() {
  const source = coachHealthSource();
  return source ? COACH_HEALTH_METRICS[source] : [];
}

/** The platform health store's name, which people pick in system settings. */
export function coachHealthStoreName() {
  return Platform.OS === "ios" ? "Apple Health" : "Health Connect";
}

function module() {
  const native = health();
  if (!native || !coachHealthSource())
    throw new Error("Health import isn’t available on this device.");
  return native;
}

/** Shows the system prompt for metrics not asked about yet; answers with those refused. */
export async function requestCoachHealth(metrics: CoachHealthMetric[]) {
  const denied = await module().requestAccess(metrics);
  return metrics.filter((metric) => denied.includes(metric));
}

/** Reads one local day of the metrics turned on, without prompting. */
export async function readCoachHealth(metrics: CoachHealthMetric[], date: string) {
  const start = new Date(`${date}T00:00:00`);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const night = coachSleepWindow(date);
  const day = await module().read(
    metrics,
    start.getTime(),
    end.getTime(),
    night.fromMs,
    night.untilMs,
  );
  return coachHealthReadings(day, metrics, date, coachHealthActivityName);
}

export async function readCoachSteps(date: string) {
  await requestCoachHealth(["steps"]);
  const { readings } = await readCoachHealth(["steps"], date);
  if (readings.steps == null)
    throw new Error(
      "No step total was available for this day. Check your device health permissions.",
    );
  return { kind: "steps", steps: readings.steps, source: coachHealthSource()! } as const;
}
