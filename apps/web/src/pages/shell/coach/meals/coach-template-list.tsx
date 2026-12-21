import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { CoachPayload } from "@rakazo/contracts";
import type { CoachMeal, CoachMealTemplate } from "@rakazo/core";
import { coachItemTotals, coachMealFromTemplate, scaleCoachItem } from "@rakazo/core";
import { Button, FieldGroup, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "../coach-fields";
import { CoachFoodItems } from "../coach-meal-form";

type Template = CoachEntry & { entry: CoachMealTemplate };

/** The owner's meal templates. Logging one opens it as a new meal to review; nothing is eaten yet. */
export function CoachTemplates({
  botId,
  onLog,
}: {
  botId: string;
  onLog: (meal: CoachMeal) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<Template>();
  const list = useQuery(
    queries.coach.entries.queryOptions({ input: { botId, kind: "meal_template", cursor } }),
  );
  if (open)
    return (
      <CoachTemplateEditor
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
    <div className="grid gap-3">
      {list.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {list.error ? <Notice tone="error">{errorText(list.error)}</Notice> : null}
      {list.isSuccess && !templates.length ? (
        <p className="text-body-sm text-muted-foreground">
          {t`Open a saved meal or recipe and choose Save as template.`}
        </p>
      ) : null}
      <ul className="grid gap-2">
        {templates.map((record) => {
          const kcal = coachItemTotals(record.entry.items).kcal;
          return (
            <li key={record.id}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 rounded-lg border border-border p-3 text-start hover:bg-muted"
                onClick={() => setOpen(record)}
              >
                <span className="min-w-0">
                  <span className="block font-medium">{record.entry.name}</span>
                  <span className="block truncate text-body-sm text-muted-foreground">
                    {record.entry.items.map((item) => item.name).join(", ")}
                  </span>
                </span>
                {kcal.value === null ? null : (
                  <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
                    {kcal.missing
                      ? t`≈ ${Math.round(kcal.value)} kcal`
                      : t`${Math.round(kcal.value)} kcal`}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        {cursor ? (
          <Button variant="secondary" size="sm" onClick={() => setCursor(undefined)}>
            {t`Latest`}
          </Button>
        ) : null}
        {list.data?.cursor ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setCursor(list.data?.cursor ?? undefined)}
          >
            {t`Older entries`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function CoachTemplateEditor({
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
  const queries = useSpaceQueries();
  const [entry, setEntry] = useState(template.entry);
  const [servings, setServings] = useState<number | null>(1);
  const [invalid, setInvalid] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const changed = entry !== template.entry;
  const write = useSave({
    save: (operation: "save" | "remove", rpc) =>
      operation === "save"
        ? rpc.coach
            .save({
              botId,
              id: template.id,
              date: template.date,
              expectedRevision: template.revision,
              entry,
            })
            .then(() => undefined)
        : rpc.coach
            .remove({ botId, id: template.id, expectedRevision: template.revision })
            .then(() => undefined),
    stale: [queries.coach.entries.key()],
    onSaved: onDone,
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
    <FieldGroup>
      <CoachTextField
        label={t`Template name`}
        value={entry.name}
        maxLength={120}
        onChange={(name) => edit({ ...entry, name })}
      />
      <CoachFoodItems
        botId={botId}
        items={entry.items}
        onChange={(items) => edit({ ...entry, items: items.map(({ foodId: _, ...item }) => item) })}
      />
      <CoachNumberField
        label={t`Servings to log`}
        value={servings}
        min={0.25}
        onChange={setServings}
      />
      <p className="text-body-sm text-muted-foreground tabular-nums">
        {kcal.value === null
          ? t`Calories unknown`
          : kcal.missing
            ? t`≈ ${Math.round(kcal.value)} kcal, some unknown`
            : t`${Math.round(kcal.value)} kcal`}
      </p>
      {invalid ? (
        <Notice tone="error">{t`Check the required fields and enter valid values before saving.`}</Notice>
      ) : null}
      {write.error ? <Notice tone="error">{errorText(write.error)}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={write.pending || portion === null || !valid}
          onClick={() => onLog(coachMealFromTemplate(entry, portion ?? 1))}
        >
          {t`Review and log meal`}
        </Button>
        {changed ? (
          <Button
            type="button"
            variant="secondary"
            disabled={write.pending}
            onClick={() => (valid ? write.run("save") : setInvalid(true))}
          >
            {t`Save template`}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" disabled={write.pending} onClick={onDone}>
          {t`Cancel`}
        </Button>
        <Button
          type="button"
          variant={confirmRemove ? "destructive" : "destructive-secondary"}
          disabled={write.pending}
          onClick={() => (confirmRemove ? write.run("remove") : setConfirmRemove(true))}
        >
          <Trash2 data-icon="inline-start" />
          {confirmRemove ? t`Confirm delete` : t`Delete`}
        </Button>
      </div>
    </FieldGroup>
  );
}
