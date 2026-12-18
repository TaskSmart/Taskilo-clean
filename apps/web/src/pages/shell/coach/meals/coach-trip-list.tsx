import { useLingui } from "@lingui/react/macro";
import { coachTripTotal } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { newClientId } from "../../../../lib/platform/client-id";
import { useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";
import { CoachReceiptImport } from "./coach-receipt-import";
import type { CoachTripDraft } from "./coach-trip-editor";
import { CoachTripEditor } from "./coach-trip-editor";

/** The owner's shopping trips: entered by hand or read from a receipt and reviewed. */
export function CoachTrips({ botId, date }: { botId: string; date: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [cursor, setCursor] = useState<string>();
  const [open, setOpen] = useState<{ trip: CoachTripDraft; duplicate?: { date: string } | null }>();
  const [importing, setImporting] = useState(false);
  const list = useQuery(
    queries.coach.entries.queryOptions({ input: { botId, kind: "shopping_trip", cursor } }),
  );
  if (open)
    return (
      <CoachTripEditor
        key={`${open.trip.id}:${open.trip.revision}`}
        botId={botId}
        trip={open.trip}
        duplicate={open.duplicate}
        onDone={() => setOpen(undefined)}
      />
    );
  if (importing)
    return (
      <CoachReceiptImport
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
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setImporting(true)}>{t`Import receipt`}</Button>
        <Button
          variant="secondary"
          onClick={() =>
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
        >
          {t`New trip`}
        </Button>
      </div>
      {list.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {list.error ? <Notice tone="error">{errorText(list.error)}</Notice> : null}
      {list.isSuccess && !trips.length ? (
        <p className="text-body-sm text-muted-foreground">{t`No entries yet.`}</p>
      ) : null}
      <ul className="grid gap-2">
        {trips.map((record) => {
          const { total } = coachTripTotal(record.entry.items);
          return (
            <li key={record.id}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 rounded-lg border border-border p-3 text-start hover:bg-muted"
                onClick={() =>
                  setOpen({
                    trip: {
                      id: record.id,
                      date: record.date,
                      revision: record.revision,
                      entry: record.entry,
                    },
                  })
                }
              >
                <span className="min-w-0">
                  <span className="block font-medium">
                    {record.entry.store || t`Shopping trip`}
                  </span>
                  <span className="block truncate text-body-sm text-muted-foreground">
                    {record.entry.items.map((item) => item.name).join(", ")}
                  </span>
                </span>
                <span className="grid shrink-0 justify-items-end text-body-sm text-muted-foreground tabular-nums">
                  <time dateTime={record.date}>{record.date}</time>
                  {total === null ? null : <span>{total}</span>}
                </span>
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
