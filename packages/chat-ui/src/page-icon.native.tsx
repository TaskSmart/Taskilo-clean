import type { ColorTokens } from "@rakazo/ui-tokens";
import type { StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";
import { PAGE_ICON } from "./page-icon";
export function PageIcon({
  colors,
  width = PAGE_ICON.width,
  style,
}: {
  /** The app's resolved palette, which can differ from the device's color scheme. */
  colors: ColorTokens;
  width?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const s = width / PAGE_ICON.width;
  const { foldX, foldY, radius } = PAGE_ICON;
  const sheet = { position: "absolute", backgroundColor: colors.card } as const;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height: PAGE_ICON.height * s }, style]}
    >
      <View
        style={[
          sheet,
          {
            left: 0,
            top: 0,
            bottom: 0,
            width: foldX * s,
            borderTopLeftRadius: radius * s,
            borderBottomLeftRadius: radius * s,
          },
        ]}
      />
      <View
        style={[
          sheet,
          {
            left: foldX * s - 0.5,
            right: 0,
            top: foldY * s,
            bottom: 0,
            borderBottomRightRadius: radius * s,
          },
        ]}
      />
      <View
        style={{
          position: "absolute",
          left: foldX * s,
          top: 0,
          width: 0,
          height: 0,
          borderLeftWidth: (PAGE_ICON.width - foldX) * s,
          borderTopWidth: foldY * s,
          borderLeftColor: colors.muted,
          borderTopColor: "transparent",
        }}
      />
      {PAGE_ICON.lines.map((line) => (
        <View
          key={line.y}
          style={{
            position: "absolute",
            left: line.x * s,
            top: line.y * s,
            width: line.width * s,
            height: line.height * s,
            borderRadius: (line.height / 2) * s,
            backgroundColor: colors.mutedForeground,
          }}
        />
      ))}
      {PAGE_ICON.bars.map((bar) => (
        <View
          key={bar.x}
          style={{
            position: "absolute",
            left: bar.x * s,
            top: bar.y * s,
            width: PAGE_ICON.barWidth * s,
            height: bar.height * s,
            borderRadius: (PAGE_ICON.barWidth / 2) * s,
            backgroundColor: colors.foreground,
          }}
        />
      ))}
    </View>
  );
}
