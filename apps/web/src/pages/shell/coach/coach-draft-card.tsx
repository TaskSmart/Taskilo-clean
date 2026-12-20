import { useLingui } from "@lingui/react/macro";
import { isServerUnreachable } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import type { ReviewCardState } from "../../../components/ai/review-card";
import { ReviewCard } from "../../../components/ai/review-card";
import { useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

const CoachDraftReview = lazy(() => import("./coach-draft-review"));
const CoachMenuReview = lazy(() => import("./meals/coach-menu-review"));

export type CoachDraftKind = "plan" | "water" | "meal" | "workout" | "recipe" | "menu";

export function useCoachDraftReview(
  botId: string,
  card: { messageId: string; draftId: string },
  kind: CoachDraftKind,
) {
  const queries = useSpaceQueries();
  const input = { botId, ...card };
  const plan = useQuery({
    ...queries.coach.reviewPlan.queryOptions({ input }),
    enabled: kind === "plan",
  });
  const log = useQuery({
    ...queries.coach.reviewLog.queryOptions({ input }),
    enabled: kind !== "plan" && kind !== "menu",
  });
  return kind === "plan" ? plan : log;
}

export function CoachDraftCard({
  botId,
  messageId,
  draftId,
  name,
  kind,
}: {
  botId: string;
  messageId: string;
  draftId: string;
  name: string;
  kind: CoachDraftKind;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const queries = useSpaceQueries();
  const entryDraft = useCoachDraftReview(botId, { messageId, draftId }, kind);
  const menu = useQuery({
    ...queries.coach.nutrition.reviewMenu.queryOptions({ input: { botId, messageId, draftId } }),
    enabled: kind === "menu",
  });
  const draft = kind === "menu" ? menu : entryDraft;
  const status = draft.data?.status;
  const entry = draft.data && "entry" in draft.data ? draft.data.entry : undefined;
  const savedTitle =
    kind === "plan"
      ? entry?.kind === "plan" && entry.active
        ? t`Plan activated`
        : t`Plan saved`
      : kind === "water"
        ? t`Water saved`
        : kind === "meal"
          ? t`Meal saved`
          : kind === "recipe"
            ? t`Recipe saved`
            : kind === "menu"
              ? t`Menu saved`
              : t`Workout saved`;
  const closedNote =
    status === "cancelled"
      ? t`Draft discarded`
      : status === "expired"
        ? t`This draft expired. Ask Coach for a new one.`
        : status === "removed"
          ? t`Entry deleted`
          : null;
  const state: ReviewCardState = draft.error
    ? {
        kind: "unavailable",
        message: isServerUnreachable(draft.error)
          ? errorText(draft.error)
          : t`This draft is unavailable.`,
      }
    : draft.isPending
      ? { kind: "loading" }
      : status === "saved" || status === "superseded"
        ? {
            kind: "done",
            title: savedTitle,
            detail: entry?.kind === "water" ? t`${entry.ml} mL` : (entry?.name ?? name),
            note: status === "superseded" ? t`The active plan has changed since.` : undefined,
            action:
              kind === "menu"
                ? undefined
                : kind !== "plan"
                  ? t`View entry`
                  : status === "superseded"
                    ? t`View active plan`
                    : t`View plan`,
          }
        : closedNote
          ? { kind: "closed", title: name, note: closedNote }
          : {
              kind: "review",
              title: name,
              action:
                kind === "plan"
                  ? t`Review plan`
                  : kind === "water"
                    ? t`Review water`
                    : kind === "meal"
                      ? t`Review meal`
                      : kind === "recipe"
                        ? t`Review recipe`
                        : kind === "menu"
                          ? t`Review menu`
                          : t`Review workout`,
            };
  return (
    <ReviewCard state={state} onOpen={() => setOpen(true)}>
      {open ? (
        <Suspense>
          {kind === "menu" ? (
            <CoachMenuReview
              botId={botId}
              messageId={messageId}
              draftId={draftId}
              onClose={() => setOpen(false)}
            />
          ) : (
            <CoachDraftReview
              botId={botId}
              messageId={messageId}
              draftId={draftId}
              kind={kind}
              onClose={() => setOpen(false)}
            />
          )}
        </Suspense>
      ) : null}
    </ReviewCard>
  );
}
