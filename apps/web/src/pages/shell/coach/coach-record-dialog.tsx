import { useLingui } from "@lingui/react/macro";
import { coachDate } from "@rakazo/core";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { CoachEntryForm } from "./coach-entry-form";

export default function CoachRecordDialog({
  botId,
  id,
  onClose,
}: {
  botId: string;
  id: string;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const record = useQuery(queries.coach.entry.queryOptions({ input: { botId, id } }));
  // A delete from this form removes the record first; keep the form until it finishes.
  const shown = useRef(record.data);
  if (record.data) shown.current = record.data;
  const entry = shown.current;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg" className="h-auto bg-dialog">
        <DialogHeader className="shrink-0 px-4 pt-4 sm:px-6">
          <DialogTitle>{t`Edit entry`}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6 sm:px-6">
          {entry ? (
            <CoachEntryForm
              botId={botId}
              initial={{
                ...entry,
                date: entry.date ?? coachDate(),
                expectedRevision: entry.revision,
              }}
              onDone={onClose}
            />
          ) : record.isPending ? (
            <p role="status">{t`Loading…`}</p>
          ) : (
            <p role="alert">{record.error ? t`This entry couldn't load.` : t`Entry deleted`}</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
