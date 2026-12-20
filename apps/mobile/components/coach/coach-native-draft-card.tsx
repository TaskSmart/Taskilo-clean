import { useLingui } from "@lingui/react/macro";
import { isServerUnreachable } from "@rakazo/core";
import { useRouter } from "expo-router";
import { errorText } from "../../lib/api/user-error";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import type { NativeReviewCardState } from "../review/native-review-card";
import { NativeReviewCard } from "../review/native-review-card";

export type CoachDraftKind = "plan" | "water" | "meal" | "workout" | "recipe" | "menu";

/** One card in a Coach message. Without `draftId` the server answers only a single-card message. */
export type CoachDraftCardRef = { messageId: string; draftId?: string };

export function useNativeCoachDraft(
  botId: string,
  card: CoachDraftCardRef,
  kind: CoachDraftKind,
  options: { onForeground?: boolean } = {},
) {
  const params = { botId, ...card };
  const plan = useScreenQuery(rpcQuery("coach/reviewPlan", params), {
    enabled: kind === "plan",
    ...options,
  });
  const log = useScreenQuery(rpcQuery("coach/reviewLog", params), {
    enabled: kind !== "plan" && kind !== "menu",
    ...options,
  });
  return kind === "plan" ? plan : log;
}

export function NativeCoachDraftCard({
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
  const router = useRouter();
  const entryDraft = useNativeCoachDraft(botId, { messageId, draftId }, kind);
  const menu = useScreenQuery(
    rpcQuery("coach/nutrition/reviewMenu", { botId, messageId, draftId }),
    {
      enabled: kind === "menu",
    },
  );
  const draft = kind === "menu" ? menu : entryDraft;
  const status = draft.data?.status;
  const entry = draft.data && "entry" in draft.data ? draft.data.entry : undefined;
  const open = () =>
    router.push({
      pathname: "/coach",
      params: { botId, draftMessageId: messageId, draftId, draftKind: kind },
    });
  const closed =
    status === "cancelled"
      ? t`Draft discarded`
      : status === "expired"
        ? t`This draft expired. Ask Coach for a new one.`
        : status === "removed"
          ? t`Entry deleted`
          : null;
  const state: NativeReviewCardState = draft.error
    ? {
        kind: "unavailable",
        title: name,
        message: isServerUnreachable(draft.error)
          ? errorText(draft.error)
          : t`This draft is unavailable.`,
      }
    : draft.isPending
      ? { kind: "loading", title: name }
      : status === "saved" || status === "superseded"
        ? {
            kind: "done",
            title:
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
                        : t`Workout saved`,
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
        : closed
          ? { kind: "closed", title: name, note: closed }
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
  return <NativeReviewCard state={state} onOpen={open} />;
}
