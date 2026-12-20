import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useRouter } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { Pressable, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { selectedSpaceId, subscribeSpaceSelection } from "../../../lib/api/api";
import {
  coachRunActiveMs,
  currentCoachRun,
  restoreCoachRun,
  subscribeCoachRun,
} from "../../../lib/coach/run-draft";
import { runDuration } from "../../../lib/coach/run-metrics";
import { isRunScreenVisible, subscribeRunScreen } from "../../../lib/coach/run-visibility";
import { useMobileTokens } from "../../../lib/native/native";
import { useAppForeground } from "../../../lib/platform/app-foreground";
import { NativeSymbol } from "../../native/native-symbol";

export default function RunBar() {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const insets = useSafeAreaInsets();
  const foreground = useAppForeground();
  const selection = useSyncExternalStore(subscribeSpaceSelection, selectedSpaceId);
  const visible = useSyncExternalStore(subscribeRunScreen, isRunScreenVisible);
  const draft = useSyncExternalStore(subscribeCoachRun, currentCoachRun);
  useEffect(() => {
    if (foreground) void bestEffort("restore active Coach recording", restoreCoachRun(selection));
  }, [foreground, selection]);
  const now = useNow(!visible && foreground && draft?.activeSince ? 1000 : null);
  if (visible || !draft || draft.finished) return null;
  const title = draft.activeSince
    ? draft.walking
      ? t`Recording walk`
      : t`Recording run`
    : draft.walking
      ? t`Walk paused`
      : t`Run paused`;
  const time = runDuration(Math.floor(coachRunActiveMs(draft, now) / 1000));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={t`Return to recording`}
      onPress={() =>
        router.push({ pathname: "/coach", params: { botId: draft.botId, view: "recording" } })
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        backgroundColor: tokens.card,
        paddingHorizontal: 18,
        paddingTop: 12,
        paddingBottom: Math.max(12, insets.bottom),
      }}
    >
      <NativeSymbol
        ios={draft.walking ? "figure.walk" : "figure.run"}
        android={draft.walking ? "walk" : "fitness"}
        size={22}
        color={tokens.brand}
      />
      <Text style={{ flex: 1, fontWeight: "600", fontSize: 16, color: tokens.foreground }}>
        {title}
      </Text>
      <Text
        style={{
          fontVariant: ["tabular-nums"],
          fontWeight: "600",
          fontSize: 17,
          color: tokens.foreground,
        }}
      >
        {time}
      </Text>
      <NativeSymbol
        ios="chevron.right"
        android="chevron-forward"
        size={16}
        color={tokens.mutedForeground}
      />
    </Pressable>
  );
}
