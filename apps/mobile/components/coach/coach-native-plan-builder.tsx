import { useLingui } from "@lingui/react/macro";
import type { CoachPlanReview, CoachPreferenceRecord, CoachUnits } from "@rakazo/contracts";
import { CoachPlanPreferences, CoachPreferences } from "@rakazo/contracts";
import { coachWeeklySchedule, ensureAiDataConsent } from "@rakazo/core";
import { useState } from "react";
import { ActivityIndicator } from "react-native";
import { refreshCoachReads } from "../../lib/api/roster-signals";
import { queryClient, rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { promptAiConsent } from "../../lib/settings/ai-consent";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import { MenuPicker } from "../ui/menu-picker";
import { CoachField, CoachNumber } from "./coach-native-fields";
import { NativeProgramImport } from "./coach-native-program-import";
import { NativeWeekdayPicker } from "./coach-native-weekdays";

type PlanBuilderProps = {
  botId: string;
} & (
  | { mode: "preferences"; onDone: () => void }
  | {
      mode: "build";
      onReview: (draft: CoachPlanReview) => void;
      onManual: (input: CoachPlanPreferences) => void;
    }
);

export function NativeCoachPlanBuilder(props: PlanBuilderProps) {
  const { t } = useLingui();
  const result = useScreenQuery(rpcQuery("coach/preferences", { botId: props.botId }));
  if (result.data !== undefined) return <PlanForm {...props} initial={result.data} />;
  if (result.error)
    return (
      <SettingsGroup>
        <SettingsRow title={result.error.message} />
      </SettingsGroup>
    );
  return <ActivityIndicator accessibilityLabel={t`Loading…`} />;
}

function PlanForm(props: PlanBuilderProps & { initial: CoachPreferenceRecord | null }) {
  const { t } = useLingui();
  const { botId, initial, mode } = props;
  const saved = initial?.preferences;
  const [input, setInput] = useState({
    goal: saved?.goal ?? "",
    equipment: saved?.equipment ?? "",
    days: saved?.days ?? 3,
    weekdays: saved?.weekdays ?? [],
    minutes: saved?.minutes ?? 30,
  });
  const [units, setUnits] = useState<CoachUnits>(saved?.units ?? "metric");
  const [revision] = useState(initial?.revision ?? 0);
  const plan = CoachPlanPreferences.safeParse(input);
  // Only units are needed here: plan fields left empty stay unset.
  const preferences = CoachPreferences.safeParse({
    goal: input.goal,
    equipment: input.equipment.trim() || undefined,
    days: input.days || undefined,
    weekdays: input.weekdays.length ? input.weekdays : undefined,
    minutes: input.minutes || undefined,
    units,
  });
  const save = useSave({
    save: (preferences: CoachPreferences, send) =>
      send("coach/savePreferences", { botId, preferences, expectedRevision: revision }),
    onSaved: (saved) => {
      queryClient.setQueryData(rpcQuery("coach/preferences", { botId }).queryKey, (current) =>
        current && current.revision > saved.revision ? current : saved,
      );
      refreshCoachReads();
      if (mode === "preferences") props.onDone();
    },
  });
  const generate = useSave({
    save: async (preferences: CoachPlanPreferences | null, send) => {
      if (!preferences) return send("coach/starterPlan", { botId });
      await ensureAiDataConsent({
        uses: ["model"],
        status: () => send("aiConsent/status", { botId, uses: ["model"] }),
        allow: (review) => send("aiConsent/allow", review),
        prompt: promptAiConsent,
      });
      return send("coach/generatePlan", { botId, preferences }, { timeoutMs: 95_000 });
    },
    onSaved:
      mode === "build"
        ? (draft) => {
            if (!input.weekdays.length) return props.onReview(draft);
            const schedule = coachWeeklySchedule(draft.entry.days.length, input.weekdays);
            props.onReview({
              ...draft,
              entry: {
                ...draft.entry,
                days: draft.entry.days.map((day, i) => ({ ...day, weekdays: schedule[i] })),
              },
            });
          }
        : undefined,
  });
  return (
    <>
      <CoachField
        label={t`Goal (optional)`}
        value={input.goal}
        maxLength={500}
        onChangeText={(goal) => setInput({ ...input, goal })}
      />
      <CoachField
        label={t`Equipment`}
        value={input.equipment}
        maxLength={120}
        onChangeText={(equipment) => setInput({ ...input, equipment })}
      />
      <CoachNumber
        label={t`Days per week`}
        value={input.days || null}
        onChange={(days) =>
          setInput({
            ...input,
            weekdays: days === input.weekdays.length ? input.weekdays : [],
            days: days ?? 0,
          })
        }
      />

      <NativeWeekdayPicker
        sessionName={t`weekly training`}
        value={input.weekdays}
        onChange={(weekdays) =>
          setInput({ ...input, weekdays, days: weekdays.length || input.days })
        }
      />

      <CoachNumber
        label={t`Minutes per session`}
        value={input.minutes || null}
        onChange={(minutes) => setInput({ ...input, minutes: minutes ?? 0 })}
      />
      {mode === "preferences" ? (
        <SettingsGroup>
          <MenuPicker
            label={t`Units`}
            choices={[
              { key: "metric", label: t`Metric (kg, km, cm)` },
              { key: "imperial", label: t`Imperial (lb, mi, in)` },
            ]}
            value={units}
            onChange={(choice) => setUnits(choice === "imperial" ? "imperial" : "metric")}
          />
        </SettingsGroup>
      ) : null}
      {mode === "preferences" ? (
        <SettingsGroup footer={save.error?.message}>
          <SettingsRow
            title={save.pending ? t`Saving…` : t`Save preferences`}
            prominent
            disabled={!preferences.success || save.pending}
            onPress={() => {
              if (preferences.success) save.run(preferences.data);
            }}
          />
        </SettingsGroup>
      ) : (
        <SettingsGroup footer={generate.error?.message}>
          <SettingsRow
            title={generate.pending ? t`Preparing plan…` : t`Generate with Coach`}
            disabled={!plan.success || generate.pending}
            onPress={() => {
              if (plan.success) generate.run(plan.data);
            }}
          />
          <SettingsRow
            title={t`Use starter plan`}
            disabled={generate.pending}
            onPress={() => generate.run(null)}
          />
          <SettingsRow
            title={t`Build manually`}
            disabled={generate.pending}
            chevron="right"
            onPress={() => props.onManual(input)}
          />
        </SettingsGroup>
      )}
      {mode === "build" ? <NativeProgramImport botId={botId} onReview={props.onReview} /> : null}
    </>
  );
}
