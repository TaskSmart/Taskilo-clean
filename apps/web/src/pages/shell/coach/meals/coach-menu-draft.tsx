import { useLingui } from "@lingui/react/macro";
import { isServerUnreachable } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import type { ReviewCardState } from "../../../../components/ai/review-card";
import { ReviewCard } from "../../../../components/ai/review-card";
import { useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";

const CoachMenuReview = lazy(() => import("./coach-menu-review"));

/** A menu Coach drafted in chat: nothing is planned until the person reviews and saves it. */
export function CoachMenuDraftCard({
  botId,
  messageId,
  draftId,
  name,
}: {
  botId: string;
  messageId: string;
  draftId: string;
  name: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const input = { botId, messageId, draftId };
  const menu = useQuery(queries.coach.nutrition.reviewMenu.queryOptions({ input }));
  const status = menu.data?.status;
  const state: ReviewCardState = menu.error
    ? {
        kind: "unavailable",
        message: isServerUnreachable(menu.error)
          ? errorText(menu.error)
          : t`This draft is unavailable.`,
      }
    : menu.isPending
      ? { kind: "loading" }
      : status === "saved" || status === "superseded"
        ? { kind: "done", title: t`Menu saved`, detail: menu.data.name }
        : status === "open"
          ? { kind: "review", title: menu.data.name, action: t`Review menu` }
          : {
              kind: "closed",
              title: name,
              note:
                status === "expired"
                  ? t`This draft expired. Ask Coach for a new one.`
                  : t`Draft discarded`,
            };
  return (
    <ReviewCard state={state} onOpen={() => setOpen(true)}>
      {open ? (
        <Suspense>
          <CoachMenuReview
            botId={botId}
            messageId={messageId}
            draftId={draftId}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      ) : null}
    </ReviewCard>
  );
}
