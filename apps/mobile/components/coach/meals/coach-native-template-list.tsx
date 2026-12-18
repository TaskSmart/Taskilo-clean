import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { CoachPayload } from "@rakazo/contracts";
import type { CoachMeal, CoachMealTemplate } from "@rakazo/core";
import { coachItemTotals, coachMealFromTemplate, scaleCoachItem } from "@rakazo/core";
import { useState } from "react";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachField, CoachNumber } from "../coach-native-fields";
import { NativeFoodItems } from "../coach-native-meal";

type Template = CoachEntry & { entry: CoachMealTemplate };

/** The owner's meal templates. Logging one opens it as a new meal to review; nothing is eaten yet. */
export function NativeTemplates({
  botId,
  onLog,
}: {
  botId: string;
  onLog: (meal: CoachMeal) => void;
}) {
  const { t } = useLingui();
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<Template>();
  const list = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "meal_template", cursor }));
  if (open)
    return (
      <NativeTemplateEditor
        key={`${open.id}:${open.revision}`}
        botId={botId}
        template={open}
        onLog={onLog}
        onDone={() => setOpen(undefined)}
      />
    );
  const templates = (list.data?.entries ?? []).filter(
    (record): record is Template => record.entry.kind === "meal_template",
  );
  return (
    <SettingsGroup
      footer={
        list.isSuccess && !templates.length
          ? t`Open a saved meal or recipe and choose Save as template.`
          : list.error
            ? errorText(list.error)
            : undefined
      }
    >
      {list.isPending ? <SettingsRow title={t`Loading…`} /> : null}
      {list.isSuccess && !templates.length ? <SettingsRow title={t`No entries yet`} /> : null}
      {templates.map((record) => {
        const kcal = coachItemTotals(record.entry.items).kcal;
        return (
          <SettingsRow
            key={record.id}
            title={record.entry.name}
            detail={record.entry.items.map((item) => item.name).join(", ")}
            value={
              kcal.value === null
                ? undefined
                : kcal.missing
                  ? t`≈ ${Math.round(kcal.value)} kcal`
                  : t`${Math.round(kcal.value)} kcal`
            }
            chevron="right"
            onPress={() => setOpen(record)}
          />
        );
      })}
      {cursor ? <SettingsRow title={t`Latest`} onPress={() => setCursor(undefined)} /> : null}
      {list.data?.cursor ? (
        <SettingsRow
          title={t`Older entries`}
          onPress={() => setCursor(list.data?.cursor ?? undefined)}
        />
      ) : null}
    </SettingsGroup>
  );
}

function NativeTemplateEditor({
  botId,
  template,
  onLog,
  onDone,
}: {
  botId: string;
  template: Template;
  onLog: (meal: CoachMeal) => void;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const [entry, setEntry] = useState(template.entry);
  const [servings, setServings] = useState<number | null>(1);
  const [invalid, setInvalid] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const write = useSave({
    save: async (operation: "save" | "remove", send) => {
      if (operation === "remove")
        await send("coach/remove", { botId, id: template.id, expectedRevision: template.revision });
      else
        await send("coach/save", {
          botId,
          id: template.id,
          date: template.date,
          expectedRevision: template.revision,
          entry,
        });
    },
    onSaved: () => {
      refreshCoachReads();
      onDone();
    },
  });
  const valid = CoachPayload.safeParse(entry).success;
  const portion = servings !== null && servings >= 0.25 && servings <= 100 ? servings : null;
  const kcal = coachItemTotals(entry.items.map((item) => scaleCoachItem(item, portion ?? 1))).kcal;
  const edit = (next: CoachMealTemplate) => {
    if (write.pending) return;
    setInvalid(false);
    setEntry(next);
  };
  return (
    <>
      <CoachField
        label={t`Template name`}
        maxLength={120}
        value={entry.name}
        onChangeText={(name) => edit({ ...entry, name })}
      />
      <NativeFoodItems
        botId={botId}
        items={entry.items}
        onChange={(items) => edit({ ...entry, items: items.map(({ foodId: _, ...item }) => item) })}
      />
      <CoachNumber label={t`Servings to log`} value={servings} onChange={setServings} />
      <SettingsGroup
        footer={
          invalid
            ? t`Check the required fields and enter valid values before saving.`
            : write.error
              ? errorText(write.error)
              : undefined
        }
      >
        <SettingsRow
          title={t`Review and log meal`}
          tinted
          value={
            kcal.value === null
              ? t`Calories unknown`
              : kcal.missing
                ? t`≈ ${Math.round(kcal.value)} kcal`
                : t`${Math.round(kcal.value)} kcal`
          }
          disabled={write.pending || portion === null || !valid}
          onPress={() => onLog(coachMealFromTemplate(entry, portion ?? 1))}
        />
        {entry !== template.entry ? (
          <SettingsRow
            title={t`Save template`}
            disabled={write.pending}
            onPress={() => (valid ? write.run("save") : setInvalid(true))}
          />
        ) : null}
        <SettingsRow
          destructive
          title={confirmRemove ? t`Confirm delete` : t`Delete`}
          disabled={write.pending}
          onPress={() => (confirmRemove ? write.run("remove") : setConfirmRemove(true))}
        />
      </SettingsGroup>
    </>
  );
}
