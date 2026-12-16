import { useLingui } from "@lingui/react/macro";
import { coachTripTotal, newClientId } from "@rakazo/core";
import { useState } from "react";
import { errorText } from "../../../lib/api/user-error";
import { rpcQuery } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { NativeReceiptImport } from "./coach-native-receipt-import";
import type { NativeTripDraft } from "./coach-native-trip-editor";
import { NativeTripEditor } from "./coach-native-trip-editor";

/** The owner's shopping trips: entered by hand or read from a receipt and reviewed. */
export function NativeTrips({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<{
    trip: NativeTripDraft;
    duplicate?: { date: string } | null;
  }>();
  const [importing, setImporting] = useState(false);
  const list = useScreenQuery(rpcQuery("coach/entries", { botId, kind: "shopping_trip", cursor }));
  if (open)
    return (
      <NativeTripEditor
        key={`${open.trip.id}:${open.trip.revision}`}
        botId={botId}
        trip={open.trip}
        duplicate={open.duplicate}
        onDone={() => setOpen(undefined)}
      />
    );
  if (importing)
    return (
      <NativeReceiptImport
        botId={botId}
        onRead={({ draft, receipt, duplicate }) => {
          setImporting(false);
          setOpen({
            trip: {
              id: newClientId(),
              date,
              revision: 0,
              entry: { kind: "shopping_trip", source: "receipt", receipt, ...draft },
            },
            duplicate,
          });
        }}
        onCancel={() => setImporting(false)}
      />
    );
  const trips = (list.data?.entries ?? []).flatMap((record) =>
    record.entry.kind === "shopping_trip" ? [{ ...record, entry: record.entry }] : [],
  );
  return (
    <>
      <SettingsGroup>
        <SettingsRow title={t`Import receipt`} tinted onPress={() => setImporting(true)} />
        <SettingsRow
          title={t`New trip`}
          onPress={() =>
            setOpen({
              trip: {
                id: newClientId(),
                date,
                revision: 0,
                entry: {
                  kind: "shopping_trip",
                  store: "",
                  source: "manual",
                  items: [{ name: "", quantity: 1, unit: "", price: null }],
                },
              },
            })
          }
        />
      </SettingsGroup>
      <SettingsGroup footer={list.error ? errorText(list.error) : undefined}>
        {list.isPending ? <SettingsRow title={t`Loading…`} /> : null}
        {list.isSuccess && !trips.length ? <SettingsRow title={t`No entries yet`} /> : null}
        {trips.map((record) => {
          const { total } = coachTripTotal(record.entry.items);
          return (
            <SettingsRow
              key={record.id}
              title={record.entry.store || t`Shopping trip`}
              detail={record.date}
              value={total === null ? undefined : String(total)}
              chevron="right"
              onPress={() =>
                setOpen({
                  trip: {
                    id: record.id,
                    date: record.date,
                    revision: record.revision,
                    entry: record.entry,
                  },
                })
              }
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
    </>
  );
}
