import { useLingui } from "@lingui/react/macro";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

/** Where a proposed change stands: waiting for review, confirmed, closed, or not readable. */
export type NativeReviewCardState =
  | { kind: "loading"; title: string }
  | { kind: "unavailable"; title: string; message: string }
  | { kind: "review"; title: string; action: string }
  | { kind: "closed"; title: string; note: string }
  | { kind: "done"; title: string; detail: string; note?: string; action?: string };

/**
 * A chat card for something the assistant proposed. Nothing is written until the person opens
 * the review and confirms it there; the card then shows what was saved.
 */
export function NativeReviewCard({
  state,
  onOpen,
}: {
  state: NativeReviewCardState;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  if (state.kind === "unavailable")
    return (
      <SettingsGroup>
        <SettingsRow title={state.title} detail={state.message} />
      </SettingsGroup>
    );
  if (state.kind === "loading")
    return (
      <SettingsGroup>
        <SettingsRow title={state.title} detail={t`Loading…`} />
      </SettingsGroup>
    );
  if (state.kind === "done")
    return (
      <SettingsGroup>
        <SettingsRow
          leading={
            <NativeSymbol
              ios="checkmark.circle.fill"
              android="checkmark-circle"
              color={tokens.success}
              size={18}
            />
          }
          title={state.title}
          detail={state.detail}
        />
        {state.action ? (
          <SettingsRow title={state.action} detail={state.note} chevron="right" onPress={onOpen} />
        ) : null}
      </SettingsGroup>
    );
  return (
    <SettingsGroup>
      {state.kind === "closed" ? (
        <SettingsRow title={state.title} detail={state.note} />
      ) : (
        <SettingsRow title={state.action} detail={state.title} chevron="right" onPress={onOpen} />
      )}
    </SettingsGroup>
  );
}
