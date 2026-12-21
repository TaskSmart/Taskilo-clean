import { Pressable } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { setInboxHidden, useSplitView } from "../lib/layout/split-view";
import { NativeSymbol } from "./native/native-symbol";

export function InboxToggle() {
  const { t } = useI18n();
  const { split, inboxHidden, foldActive } = useSplitView();
  if (!split || foldActive) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={inboxHidden ? t("Show list") : t("Hide")}
      onPress={() => setInboxHidden(!inboxHidden)}
      style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
    >
      <NativeSymbol ios="sidebar.left" android="list-outline" />
    </Pressable>
  );
}
