import { useLingui } from "@lingui/react/macro";
import { COACH_ACTIVE_PLAN_ID } from "@rakazo/contracts";
import { coachDate, isServerUnreachable } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useRef } from "react";
import { ActivityIndicator } from "react-native";
import { refreshCoachReads, useLiveStream } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";
import type { CoachDraftCardRef } from "./coach-native-draft-card";
import { useNativeCoachDraft } from "./coach-native-draft-card";
import { NativeCoachEditor } from "./coach-native-editor";

function coachReviewKind(draftKind: string | undefined) {
  return draftKind === "water" ||
    draftKind === "meal" ||
    draftKind === "workout" ||
    draftKind === "recipe"
    ? draftKind
    : "plan";
}

export function NativeCoachDraftReview({
  botId,
  card,
  draftKind,
}: {
  botId: string;
  card: CoachDraftCardRef;
  draftKind?: string;
}) {
  const kind = coachReviewKind(draftKind);
  const { t } = useLingui();
  const router = useRouter();
  const query = useNativeCoachDraft(botId, card, kind, { onForeground: false });
  const loaded = query.isFetchedAfterMount && !query.error ? query.data : undefined;
  const status = loaded?.status;
  const active = useScreenQuery(rpcQuery("coach/activePlan", { botId }), {
    enabled: kind === "plan" && query.isSuccess,
  });
  // A plan receipt shows the plan as activated; editing it changes the plan that is active now.
  const activeReceipt =
    kind === "plan" &&
    (status === "saved" || status === "superseded") &&
    loaded?.id === COACH_ACTIVE_PLAN_ID;
  const current = activeReceipt
    ? (active.data ?? undefined)
    : status === "open" || status === "saved"
      ? loaded
      : undefined;
  // A delete or discard from this editor updates the card first; keep the editor until it closes.
  const shown = useRef(current);
  if (current) shown.current = current;
  const draft = shown.current;
  useLiveStream(query.isSuccess);
  useScreenHeader({
    title: draft
      ? undefined
      : kind === "plan"
        ? t`Review plan`
        : kind === "water"
          ? t`Review water`
          : kind === "meal"
            ? t`Review meal`
            : kind === "recipe"
              ? t`Review recipe`
              : t`Review workout`,
    action: draft ? undefined : null,
  });
  if (query.error || (loaded && !draft && (!activeReceipt || active.isSuccess)))
    return (
      <SettingsGroup>
        <SettingsRow
          title={
            isServerUnreachable(query.error)
              ? errorText(query.error)
              : t`This draft is unavailable.`
          }
        />
      </SettingsGroup>
    );
  if (!draft) return <ActivityIndicator accessibilityLabel={t`Loading…`} />;
  return (
    <NativeCoachEditor
      botId={botId}
      draft={{
        ...draft,
        date: draft.date ?? coachDate(),
        ...(activeReceipt ? {} : { chatDraft: card }),
      }}
      active={active.data}
      review={status === "open" ? kind : undefined}
      onClose={() => {
        refreshCoachReads();
        router.back();
      }}
    />
  );
}
