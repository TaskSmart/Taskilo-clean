import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { COACH_REST_STEP_SECONDS, coachAdjustRest, coachRestRemaining } from "@rakazo/core";
import { useEffect } from "react";
import { AccessibilityInfo } from "react-native";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";

/**
 * The running rest between sets. Screen readers can swipe the rest row up or down to lengthen or
 * shorten it.
 */
export function CoachNativeRestTimer({
  until,
  pending,
  onChange,
}: {
  until: number;
  pending: boolean;
  onChange: (until: number | undefined) => void;
}) {
  const { t } = useLingui();
  const now = useNow(1000);
  const over = until <= now;
  const step = COACH_REST_STEP_SECONDS;
  const overText = t`Rest over`;
  useEffect(() => {
    if (over) AccessibilityInfo.announceForAccessibility(overText);
  }, [over, overText]);
  const adjust = (seconds: number) => onChange(coachAdjustRest(until, Date.now(), seconds));
  return (
    <SettingsGroup>
      <SettingsRow
        title={over ? overText : t`Rest`}
        value={over ? undefined : coachRestRemaining(until, now)}
        accessible
        accessibilityRole="adjustable"
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (pending) return;
          if (nativeEvent.actionName === "increment") adjust(step);
          if (nativeEvent.actionName === "decrement" && !over) adjust(-step);
        }}
      />
      {over ? null : (
        <SettingsRow
          title={t`Shorten by ${step} seconds`}
          disabled={pending}
          onPress={() => adjust(-step)}
        />
      )}
      <SettingsRow
        title={t`Lengthen by ${step} seconds`}
        disabled={pending}
        onPress={() => adjust(step)}
      />
      <SettingsRow title={t`Clear timer`} disabled={pending} onPress={() => onChange(undefined)} />
    </SettingsGroup>
  );
}
