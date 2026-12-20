import { useLingui } from "@lingui/react/macro";
import { COACH_ACTIVE_PLAN_ID } from "@rakazo/contracts";
import { coachDate, isServerUnreachable } from "@rakazo/core";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";
import type { CoachDraftKind } from "./coach-draft-card";
import { useCoachDraftReview } from "./coach-draft-card";
import { CoachEntryForm } from "./coach-entry-form";

export default function CoachDraftReview({
  botId,
  messageId,
  draftId,
  kind,
  onClose,
}: {
  botId: string;
  messageId: string;
  draftId: string;
  kind: CoachDraftKind;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const draft = useCoachDraftReview(botId, { messageId, draftId }, kind);
  const active = useQuery({
    ...queries.coach.activePlan.queryOptions({ input: { botId } }),
    enabled: kind === "plan",
  });
  const status = draft.data?.status;
  const saved = status === "saved" || status === "superseded";
  // A plan receipt shows the plan as activated; editing it changes the plan that is active now.
  const activeReceipt = kind === "plan" && saved && draft.data?.id === COACH_ACTIVE_PLAN_ID;
  const current = activeReceipt
    ? active.data && { ...active.data, status }
    : saved || status === "open"
      ? draft.data
      : undefined;
  // A delete or discard from this form updates the card first; keep the form until it finishes.
  const shown = useRef(current);
  if (current) shown.current = current;
  const record = shown.current;
  const ready =
    Boolean(record) ||
    (draft.isFetchedAfterMount && !draft.error && (!activeReceipt || active.isSuccess));
  const title = saved
    ? kind === "plan"
      ? t`Training plan`
      : t`Edit entry`
    : kind === "plan"
      ? t`Review plan`
      : kind === "water"
        ? t`Review water`
        : kind === "meal"
          ? t`Review meal`
          : kind === "recipe"
            ? t`Review recipe`
            : t`Review workout`;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg" className="h-auto bg-dialog">
        <DialogHeader className="shrink-0 px-4 pt-4 sm:px-6">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {ready && record ? (
          <CoachEntryForm
            botId={botId}
            initial={{
              ...record,
              date: record.date ?? coachDate(),
              expectedRevision: record.revision,
              ...(activeReceipt ? {} : { chatDraft: { messageId, draftId } }),
            }}
            activePlan={active.data}
            review
            onDone={onClose}
          />
        ) : (
          <div className="px-4 pt-4 pb-6 sm:px-6">
            {ready || draft.error ? (
              <p role="alert">
                {isServerUnreachable(draft.error)
                  ? errorText(draft.error)
                  : t`This draft is unavailable.`}
              </p>
            ) : (
              <p role="status">{t`Loading…`}</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
