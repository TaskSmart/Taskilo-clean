import type {
  CoachDeviceSource,
  CoachEntry,
  CoachHealthMetric,
  CoachHealthValue,
  RpcOutput,
} from "@rakazo/contracts";

type Day = RpcOutput<"coach/today">;

/** Keep the private chat preview short. The linked log has the entire day. */
export function coachMealPreview(entries: readonly CoachEntry[], date: string) {
  return entries
    .flatMap(({ id, entry, date: logged }) => {
      if (logged !== date || entry.kind !== "meal") return [];
      const foods = entry.items.map(({ name, portion }) => {
        if (name === entry.name && entry.items.length === 1) return portion;
        return portion ? `${name} (${portion})` : name;
      });
      return [
        { id, title: entry.name, time: entry.time, detail: foods.filter(Boolean).join(" · ") },
      ];
    })
    .sort((a, b) => (a.time ?? "24:00").localeCompare(b.time ?? "24:00"))
    .slice(0, 6);
}

type Reading = {
  metric: CoachHealthMetric;
  value: number;
  source?: CoachDeviceSource;
  local?: boolean;
};

/** Manual corrections take priority over live phone values, which supersede older imports. */
export function coachChatReadings(
  day: Day,
  imports: readonly CoachHealthValue[],
  local: readonly CoachHealthValue[],
  metric?: CoachHealthMetric,
) {
  const rows = new Map<CoachHealthMetric, Reading>();
  for (const item of imports) if (!rows.has(item.metric)) rows.set(item.metric, item);
  const saved = (key: CoachHealthMetric, value: number | null | undefined) => {
    if (value != null) rows.set(key, { metric: key, value, source: day.healthSources?.[key] });
  };
  saved("steps", day.steps);
  saved("distance", day.distanceMeters);
  saved("active_energy", day.activeKcal);
  saved("sleep", day.sleepMinutes);
  saved("weight", day.weightKg);
  saved("body_fat", day.bodyFatPercent);
  saved("waist", day.waistCm);
  saved("resting_heart_rate", day.restingHeartRate);
  if (day.waterMl) saved("hydration", day.waterMl);
  for (const item of local) {
    const prior = rows.get(item.metric);
    if (!prior || prior.source) rows.set(item.metric, { ...item, local: true });
  }
  return [...rows.values()].filter((item) => !metric || item.metric === metric);
}
