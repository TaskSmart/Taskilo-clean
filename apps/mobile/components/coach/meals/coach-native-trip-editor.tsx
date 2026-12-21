import { useLingui } from "@lingui/react/macro";
import { CoachShoppingTripEntry } from "@rakazo/contracts";
import type { CoachShoppingTrip } from "@rakazo/core";
import { coachTripTotal } from "@rakazo/core";
import { useState } from "react";
import { View } from "react-native";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { errorText } from "../../../lib/api/user-error";
import { useMobileTokens } from "../../../lib/native/native";
import { useSave } from "../../../lib/query/query";
import { NativeSymbol } from "../../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { CoachField, CoachNumber } from "../coach-native-fields";

export type NativeTripDraft = {
  id: string;
  date: string;
  revision: number;
  entry: CoachShoppingTrip;
};

/** Edits a trip. A saved trip offers to add its bought items to the pantry; buying adds nothing by itself. */
export function NativeTripEditor({
  botId,
  trip,
  duplicate,
  onDone,
}: {
  botId: string;
  trip: NativeTripDraft;
  duplicate?: { date: string } | null;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(trip);
  const [invalid, setInvalid] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { entry } = draft;
  const saved = draft.revision > 0 && entry === trip.entry;
  const write = useSave({
    save: async (operation: "save" | "remove", send) => {
      if (operation === "remove")
        await send("coach/remove", { botId, id: draft.id, expectedRevision: draft.revision });
      else
        await send("coach/nutrition/saveTrip", {
          botId,
          id: draft.id,
          date: draft.date,
          expectedRevision: draft.revision,
          entry,
        });
    },
    onSaved: () => {
      refreshCoachReads();
      onDone();
    },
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
    <>
      {duplicate || (entry.source === "receipt" && !draft.revision) ? (
        <SettingsGroup>
          <SettingsRow
            title={
              duplicate
                ? t`This looks like the trip saved on ${duplicate.date}.`
                : t`Check the items, amounts and prices before saving.`
            }
          />
        </SettingsGroup>
      ) : null}
      <CoachField
        label={t`Store`}
        maxLength={120}
        value={entry.store}
        onChangeText={(store) => edit({ ...entry, store })}
      />
      {entry.items.map((item, index) => (
        <View key={index} style={{ gap: 8 }}>
          <SettingsGroup>
            <SettingsRow
              title={item.name.trim() || t`Item ${index + 1}`}
              detail={
                item.quantity > 0
                  ? [item.quantity, item.unit].join(" ").trim()
                  : t`Enter a quantity`
              }
              value={item.price === null ? undefined : String(item.price)}
              chevron={expanded === index ? "down" : "right"}
              accessibilityState={{ expanded: expanded === index }}
              onPress={() => setExpanded(expanded === index ? null : index)}
            />
          </SettingsGroup>
          {expanded === index ? (
            <>
              <CoachField
                label={t`Item`}
                maxLength={120}
                value={item.name}
                onChangeText={(name) => changeItem(index, { name })}
              />
              <CoachNumber
                label={t`Quantity`}
                value={item.quantity || null}
                onChange={(quantity) => changeItem(index, { quantity: quantity ?? 0 })}
              />
              <CoachField
                label={t`Unit`}
                maxLength={48}
                value={item.unit}
                onChangeText={(unit) => changeItem(index, { unit })}
              />
              <CoachNumber
                label={t`Price`}
                value={item.price}
                onChange={(price) => changeItem(index, { price })}
              />
              {entry.items.length > 1 ? (
                <SettingsGroup>
                  <SettingsRow
                    destructive
                    title={t`Remove item`}
                    disabled={write.pending}
                    onPress={() => {
                      setExpanded(null);
                      edit({ ...entry, items: entry.items.filter((_, at) => at !== index) });
                    }}
                  />
                </SettingsGroup>
              ) : null}
            </>
          ) : null}
        </View>
      ))}
      <SettingsGroup
        footer={
          invalid
            ? t`Each item needs a name and a quantity above zero.`
            : write.error
              ? errorText(write.error)
              : undefined
        }
      >
        {entry.items.length < 200 ? (
          <SettingsRow
            title={t`Add item`}
            disabled={write.pending}
            onPress={() => {
              setExpanded(entry.items.length);
              edit({
                ...entry,
                items: [...entry.items, { name: "", quantity: 1, unit: "", price: null }],
              });
            }}
          />
        ) : null}
        <SettingsRow
          title={t`Total`}
          value={
            total.total === null
              ? t`No prices`
              : total.missing
                ? t`${total.total}, some missing`
                : String(total.total)
          }
        />
        {!saved ? (
          <SettingsRow
            title={t`Save trip`}
            tinted
            disabled={write.pending}
            onPress={() =>
              CoachShoppingTripEntry.safeParse(entry).success ? write.run("save") : setInvalid(true)
            }
          />
        ) : null}
        {trip.revision ? (
          <SettingsRow
            destructive
            title={confirmRemove ? t`Confirm delete` : t`Delete`}
            disabled={write.pending}
            onPress={() => (confirmRemove ? write.run("remove") : setConfirmRemove(true))}
          />
        ) : null}
      </SettingsGroup>
      {saved ? <NativeTripStock botId={botId} trip={draft} onStocked={setDraft} /> : null}
    </>
  );
}

function NativeTripStock({
  botId,
  trip,
  onStocked,
}: {
  botId: string;
  trip: NativeTripDraft;
  onStocked: (trip: NativeTripDraft) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const [skipped, setSkipped] = useState(new Set<string>());
  const open = trip.entry.items.filter((item) => !item.stocked);
  const stock = useSave({
    save: (names: string[], send) =>
      send("coach/nutrition/stockTrip", {
        botId,
        id: trip.id,
        expectedRevision: trip.revision,
        names,
      }),
    onSaved: (saved) => {
      refreshCoachReads();
      onStocked(saved);
    },
  });
  if (!open.length)
    return (
      <SettingsGroup>
        <SettingsRow title={t`All items are in your pantry.`} />
      </SettingsGroup>
    );
  const chosen = open.filter((item) => !skipped.has(item.name));
  return (
    <SettingsGroup
      label={t`Add to pantry`}
      footer={stock.error ? errorText(stock.error) : undefined}
    >
      {open.map((item, index) => {
        const checked = !skipped.has(item.name);
        return (
          <SettingsRow
            key={`${item.name}-${index}`}
            title={item.name}
            detail={[item.quantity, item.unit].filter((part) => part !== "").join(" ")}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            onPress={() => {
              const next = new Set(skipped);
              if (checked) next.add(item.name);
              else next.delete(item.name);
              setSkipped(next);
            }}
            trailing={
              checked ? (
                <NativeSymbol
                  ios="checkmark"
                  android="checkmark"
                  color={tokens.primary}
                  size={17}
                />
              ) : null
            }
          />
        );
      })}
      <SettingsRow
        title={t`Add ${chosen.length} items to pantry`}
        tinted
        disabled={!chosen.length || stock.pending}
        onPress={() => stock.run(chosen.map((item) => item.name))}
      />
    </SettingsGroup>
  );
}
