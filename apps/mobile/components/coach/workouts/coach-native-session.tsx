import { useLingui } from "@lingui/react/macro";
import { useCoachSession } from "@rakazo/chat-ui/hooks";
import type { CoachWorkout } from "@rakazo/core";
import { coachCheckInWeight, coachPrescription, coachSetAmount } from "@rakazo/core";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useCoachUnits } from "../../../lib/coach/units";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { Checkmark } from "../../ui/row-accessories";
import { CoachDateRow, CoachField, CoachNumber } from "../coach-native-fields";
import { NativeGuide } from "./native-guide";

type Props = {
  botId: string;
  entry: CoachWorkout;
  change: (workout: CoachWorkout) => void;
  submit: (workout: CoachWorkout) => void;
  date: string;
  onDate: (date: string) => void;
  pending: boolean;
  tools: ReactNode;
  renderSet: (index: number, toggleDone: () => void) => ReactNode;
};

export function NativeSession({
  botId,
  entry,
  change,
  submit,
  date,
  onDate,
  pending,
  tools,
  renderSet,
}: Props) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const {
    details,
    setDetails,
    editing,
    setEditing,
    energy,
    setEnergy,
    blocks,
    open,
    done,
    kcal,
    check,
    toggle,
  } = useCoachSession(entry, submit);
  const history = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "check_in" }), {
    enabled: energy,
  });
  const suggested = coachCheckInWeight(history.data?.entries, date);
  const activities = [
    { key: "strength", label: t`Weight training` },
    { key: "bodyweight", label: t`Bodyweight` },
    { key: "circuit", label: t`Moderate circuit` },
    { key: "vigorous", label: t`Vigorous lifting` },
  ] as const;
  const total = blocks.length;
  const progress = t`${done} of ${total} exercises`;
  const calories = kcal === null ? t`Estimate calories` : t`≈ ${kcal} active kcal`;

  return (
    <>
      <SettingsGroup>
        <SettingsRow
          prominent
          title={entry.name || t`Workout details`}
          detail={entry.trainingPlan?.name}
          chevron={details ? "down" : "right"}
          onPress={() => setDetails(!details)}
        />
        {details ? (
          <CoachDateRow label={t`Date`} value={date} onChange={onDate} disabled={pending} />
        ) : null}
        <SettingsRow
          title={progress}
          value={calories}
          chevron={energy ? "down" : "right"}
          onPress={() => setEnergy(!energy)}
        />
      </SettingsGroup>
      {details ? (
        <CoachField
          label={t`Workout name`}
          maxLength={120}
          value={entry.name}
          onChangeText={(name) => change({ ...entry, name })}
        />
      ) : null}
      {energy ? (
        <View style={{ gap: 10 }}>
          <SettingsGroup
            footer={t`Estimates use training time and weight after your first completed set.`}
          >
            <MenuPicker
              label={t`Activity`}
              choices={[...activities]}
              value={entry.activity ?? "strength"}
              onChange={(value) =>
                change({ ...entry, activity: activities.find((item) => item.key === value)?.key })
              }
            />
            {suggested && suggested !== entry.bodyWeightKg ? (
              <SettingsRow
                title={t`Use last check-in`}
                value={shown.weight(suggested)}
                onPress={() => change({ ...entry, bodyWeightKg: suggested })}
              />
            ) : null}
          </SettingsGroup>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <View style={{ flex: 1 }}>
              <CoachNumber
                label={t`Body weight (${shown.weightUnit})`}
                value={entry.bodyWeightKg ? shown.weightField(entry.bodyWeightKg) : null}
                onChange={(value) =>
                  change({ ...entry, bodyWeightKg: shown.storeWeight(value) ?? undefined })
                }
              />
            </View>
            <View style={{ flex: 1 }}>
              <CoachNumber
                label={t`Minutes trained`}
                value={entry.minutes ?? null}
                onChange={(value) => change({ ...entry, minutes: value ?? undefined })}
              />
            </View>
          </View>
        </View>
      ) : null}
      {tools}
      {blocks.map((block) => {
        const { start, name, sets, completed } = block;
        const expanded = open === start;
        const complete = completed === sets.length;
        const action = complete ? t`Undo exercise` : t`Complete exercise`;
        const count = sets.length;
        const prescription = coachPrescription(block);
        const tally = complete ? t`Done` : t`${completed}/${count} sets`;

        return (
          <View key={block.id + start} style={{ gap: 10 }}>
            <SettingsGroup>
              <SettingsRow
                title={name}
                prominent={expanded}
                detail={prescription}
                value={tally}
                leading={complete ? <Checkmark /> : undefined}
                chevron={expanded ? "down" : "right"}
                accessibilityState={{ expanded }}
                onPress={() => toggle(start)}
              />
              {expanded
                ? sets.map((set, i) => {
                    const index = start + i;
                    const amount = coachSetAmount(set);
                    const label = set.warmup ? t`Warm-up ${i + 1}` : t`Set ${i + 1}`;
                    const detail = [
                      amount
                        ? set.seconds || set.plannedSeconds
                          ? t`${amount} s`
                          : t`${amount} reps`
                        : t`Enter reps`,
                      set.kg != null ? shown.weight(set.kg) : null,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    const edit = editing === index;

                    return (
                      <SettingsRow
                        key={index}
                        title={label}
                        detail={detail}
                        chevron={edit ? "down" : "right"}
                        leading={set.done ? <Checkmark /> : undefined}
                        accessibilityState={{ expanded: edit }}
                        onPress={() => setEditing(edit ? undefined : index)}
                      />
                    );
                  })
                : null}
              {expanded && block.ready ? (
                <SettingsRow
                  title={action}
                  tinted
                  disabled={pending}
                  accessibilityLabel={`${action} ${name}`}
                  onPress={() => check(start, count, !complete)}
                />
              ) : null}
            </SettingsGroup>
            {expanded && editing !== undefined && editing >= start && editing < start + count ? (
              <View key={editing}>
                {renderSet(editing, () => check(editing, 1, !entry.sets[editing]?.done))}
              </View>
            ) : null}
            {expanded ? (
              <NativeGuide key={block.id} botId={botId} exerciseId={block.id} name={name} />
            ) : null}
          </View>
        );
      })}
    </>
  );
}
