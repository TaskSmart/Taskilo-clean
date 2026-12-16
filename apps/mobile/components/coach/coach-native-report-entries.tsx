import { MenuView } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import { coachReportFromSources } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { HEADER_CONTROL_SIZE } from "../../lib/native/native-controls";
import { GlassSurface } from "../native/glass-surface";
import { NativeSymbol } from "../native/native-symbol";

/** Opens a saved report's records in the ordinary Coach editor, outside the page sandbox. */
export function CoachNativeReportEntries({ sources }: { sources?: Record<string, unknown> }) {
  const { i18n } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const colorScheme = useResolvedAppearance();
  const report = coachReportFromSources(sources);
  if (!report?.botId || report.entries.length === 0) return null;
  const botId = report.botId;
  const circle = {
    width: HEADER_CONTROL_SIZE,
    height: HEADER_CONTROL_SIZE,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  return (
    <GlassSurface
      shape="circle"
      style={circle}
      fallbackStyle={{ borderRadius: HEADER_CONTROL_SIZE / 2, backgroundColor: tokens.card }}
    >
      <MenuView
        title={report.labels.entries}
        actions={report.entries.map((entry) => ({
          id: entry.id,
          title: entry.name,
          subtitle: i18n.date(`${entry.date}T00:00:00`, { month: "short", day: "numeric" }),
        }))}
        colorScheme={colorScheme}
        onPressAction={({ nativeEvent }) =>
          router.push({ pathname: "/coach", params: { botId, entryId: nativeEvent.event } })
        }
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={report.labels.entries}
          style={circle}
        >
          <NativeSymbol ios="list.bullet" android="list" size={18} color={tokens.foreground} />
        </View>
      </MenuView>
    </GlassSurface>
  );
}
