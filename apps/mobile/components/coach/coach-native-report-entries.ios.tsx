import { Button, Host, Menu } from "@expo/ui/swift-ui";
import { buttonStyle, controlSize, labelStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { useLingui } from "@lingui/react/macro";
import { coachReportFromSources } from "@rakazo/contracts";
import { useRouter } from "expo-router";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { iosAtLeast } from "../../lib/native/native-controls";

/** Opens a saved report's records in the ordinary Coach editor, outside the page sandbox. */
export function CoachNativeReportEntries({ sources }: { sources?: Record<string, unknown> }) {
  const { i18n } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const report = coachReportFromSources(sources);
  if (!report?.botId || report.entries.length === 0) return null;
  const botId = report.botId;
  return (
    <Host colorScheme={scheme} matchContents style={{ alignSelf: "flex-start" }}>
      <Menu
        label={report.labels.entries}
        systemImage="list.bullet"
        modifiers={[
          buttonStyle(iosAtLeast(26) ? "glass" : "bordered"),
          controlSize("regular"),
          labelStyle("iconOnly"),
          tint(tokens.foreground),
        ]}
      >
        {report.entries.map((entry) => (
          <Button
            key={entry.id}
            label={`${entry.name}\n${i18n.date(`${entry.date}T00:00:00`, { month: "short", day: "numeric" })}`}
            onPress={() =>
              router.push({ pathname: "/coach", params: { botId, entryId: entry.id } })
            }
          />
        ))}
      </Menu>
    </Host>
  );
}
