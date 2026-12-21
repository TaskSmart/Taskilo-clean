import { useLingui } from "@lingui/react/macro";
import { CoachShoppingTripEntry } from "@rakazo/contracts";
import type { CoachShoppingTrip } from "@rakazo/core";
import { coachTripTotal } from "@rakazo/core";
import { Button, Checkbox, FieldGroup, Label } from "@rakazo/ui-web";
import { ChevronDown, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachNumberField, CoachTextField } from "../coach-fields";

export type CoachTripDraft = {
  id: string;
  date: string;
  revision: number;
  entry: CoachShoppingTrip;
};

const emptyItem = (): CoachShoppingTrip["items"][number] => ({
  name: "",
  quantity: 1,
  unit: "",
  price: null,
});

/** Edits a trip. A saved trip offers to add its bought items to the pantry; buying adds nothing by itself. */
export function CoachTripEditor({
  botId,
  trip,
  duplicate,
  onDone,
}: {
  botId: string;
  trip: CoachTripDraft;
  /** The saved trip a receipt looks like, shown before the user saves it again. */
  duplicate?: { date: string } | null;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [draft, setDraft] = useState(trip);
  const [invalid, setInvalid] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { entry } = draft;
  const saved = draft.revision > 0 && entry === trip.entry;
  const stale = [queries.coach.entries.key(), queries.coach.entry.key()];
  const write = useSave({
    save: (operation: "save" | "remove", rpc) =>
      operation === "save"
        ? rpc.coach.nutrition
            .saveTrip({
              botId,
              id: draft.id,
              date: draft.date,
              expectedRevision: draft.revision,
              entry,
            })
            .then(() => undefined)
        : rpc.coach
            .remove({ botId, id: draft.id, expectedRevision: draft.revision })
            .then(() => undefined),
    stale,
    onSaved: onDone,
  });
  const edit = (next: CoachShoppingTrip) => {
    if (write.pending) return;
    setInvalid(false);
    setDraft({ ...draft, entry: next });
  };
  const changeItem = (index: number, patch: Partial<CoachShoppingTrip["items"][number]>) =>
    edit({
      ...entry,
      items: entry.items.map((item, at) => (at === index ? { ...item, ...patch } : item)),
    });
  const [expanded, setExpanded] = useState<number | null>(() =>
    entry.items.length === 1 && !entry.items[0]?.name ? 0 : null,
  );
  const total = coachTripTotal(entry.items);
  return (
    <FieldGroup>
      {duplicate ? (
        <Notice tone="warning">{t`This looks like the trip saved on ${duplicate.date}.`}</Notice>
      ) : null}
      {entry.source === "receipt" && !draft.revision ? (
        <p className="text-body-sm text-muted-foreground">{t`Check the items, amounts and prices before saving.`}</p>
      ) : null}
      <CoachTextField
        label={t`Store`}
        value={entry.store}
        maxLength={120}
        onChange={(store) => edit({ ...entry, store })}
      />
      <CoachTextField
        label={t`Date`}
        type="date"
        value={draft.date}
        onChange={(date) => setDraft({ ...draft, date })}
      />
      {entry.items.map((item, index) => (
        <div key={index} className="grid gap-3 rounded-lg border border-border p-3">
          <button
            type="button"
            className="flex items-center justify-between gap-3 text-start"
            aria-expanded={expanded === index}
            onClick={() => setExpanded(expanded === index ? null : index)}
          >
            <span className="min-w-0 break-words font-medium">
              {item.name.trim() || t`Item ${index + 1}`}
              <span className="block text-body-sm text-muted-foreground">
                {item.quantity > 0
                  ? [item.quantity, item.unit].join(" ").trim()
                  : t`Enter a quantity`}
              </span>
            </span>
            <span className="flex items-center gap-2 tabular-nums">
              {item.price}
              <ChevronDown
                aria-hidden
                className={expanded === index ? "size-4 rotate-180" : "size-4"}
              />
            </span>
          </button>
          {expanded === index ? (
            <fieldset className="grid gap-3">
              <CoachTextField
                label={t`Item`}
                value={item.name}
                maxLength={120}
                onChange={(name) => changeItem(index, { name })}
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <CoachNumberField
                  label={t`Quantity`}
                  value={item.quantity || null}
                  onChange={(quantity) => changeItem(index, { quantity: quantity ?? 0 })}
                />
                <CoachTextField
                  label={t`Unit`}
                  value={item.unit}
                  maxLength={48}
                  onChange={(unit) => changeItem(index, { unit })}
                />
                <CoachNumberField
                  label={t`Price`}
                  value={item.price}
                  onChange={(price) => changeItem(index, { price })}
                />
              </div>
              {entry.items.length > 1 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="justify-self-start"
                  onClick={() => {
                    setExpanded(null);
                    edit({ ...entry, items: entry.items.filter((_, at) => at !== index) });
                  }}
                >
                  {t`Remove item`}
                </Button>
              ) : null}
            </fieldset>
          ) : null}
        </div>
      ))}
      {entry.items.length < 200 ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setExpanded(entry.items.length);
            edit({ ...entry, items: [...entry.items, emptyItem()] });
          }}
        >
          {t`Add item`}
        </Button>
      ) : null}
      <p className="text-body-sm text-muted-foreground tabular-nums">
        {total.total === null
          ? t`No prices`
          : total.missing
            ? t`Total ${total.total}, some prices missing`
            : t`Total ${total.total}`}
      </p>
      {invalid ? (
        <Notice tone="error">{t`Each item needs a name and a quantity above zero.`}</Notice>
      ) : null}
      {write.error ? <Notice tone="error">{errorText(write.error)}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        {!saved ? (
          <Button
            type="button"
            disabled={write.pending}
            onClick={() =>
              CoachShoppingTripEntry.safeParse(entry).success ? write.run("save") : setInvalid(true)
            }
          >
            {t`Save trip`}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" disabled={write.pending} onClick={onDone}>
          {t`Cancel`}
        </Button>
        {trip.revision ? (
          <Button
            type="button"
            variant={confirmRemove ? "destructive" : "destructive-secondary"}
            disabled={write.pending}
            onClick={() => (confirmRemove ? write.run("remove") : setConfirmRemove(true))}
          >
            <Trash2 data-icon="inline-start" />
            {confirmRemove ? t`Confirm delete` : t`Delete`}
          </Button>
        ) : null}
      </div>
      {saved ? <CoachTripStock botId={botId} trip={draft} onStocked={setDraft} /> : null}
    </FieldGroup>
  );
}

function CoachTripStock({
  botId,
  trip,
  onStocked,
}: {
  botId: string;
  trip: CoachTripDraft;
  onStocked: (trip: CoachTripDraft) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const open = trip.entry.items.filter((item) => !item.stocked);
  const [skipped, setSkipped] = useState(new Set<string>());
  const stock = useSave({
    save: (names: string[], rpc) =>
      rpc.coach.nutrition.stockTrip({ botId, id: trip.id, expectedRevision: trip.revision, names }),
    stale: [queries.coach.entries.key(), queries.coach.pantryRecipes.key()],
    onSaved: (saved) => onStocked(saved),
  });
  if (!open.length)
    return <p className="text-body-sm text-muted-foreground">{t`All items are in your pantry.`}</p>;
  const chosen = open.filter((item) => !skipped.has(item.name));
  return (
    <fieldset className="grid gap-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-label font-medium">{t`Add to pantry`}</legend>
      {open.map((item, index) => (
        <div key={`${item.name}-${index}`} className="flex items-center gap-2 text-body-sm">
          <Checkbox
            id={`${id}-${index}`}
            checked={!skipped.has(item.name)}
            onCheckedChange={() => {
              const next = new Set(skipped);
              if (next.has(item.name)) next.delete(item.name);
              else next.add(item.name);
              setSkipped(next);
            }}
          />
          <Label htmlFor={`${id}-${index}`} className="flex-1">
            {item.name}
            <span className="ms-2 text-muted-foreground tabular-nums">
              {[item.quantity, item.unit].filter((part) => part !== "").join(" ")}
            </span>
          </Label>
        </div>
      ))}
      {stock.error ? <Notice tone="error">{errorText(stock.error)}</Notice> : null}
      <Button
        type="button"
        variant="secondary"
        className="justify-self-start"
        disabled={!chosen.length || stock.pending}
        onClick={() => stock.run(chosen.map((item) => item.name))}
      >
        {t`Add ${chosen.length} items to pantry`}
      </Button>
    </fieldset>
  );
}
