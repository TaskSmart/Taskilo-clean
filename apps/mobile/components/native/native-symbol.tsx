import Ionicons from "@react-native-vector-icons/ionicons";
import { MaterialDesignIcons } from "@react-native-vector-icons/material-design-icons";
import type { SymbolWeight } from "expo-symbols";
import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";
import type { ColorValue } from "react-native";
import { useMobileTokens } from "../../lib/native/native";

export function NativeSymbol({
  ios,
  android,
  size = 18,
  color,
  weight = "medium",
}: {
  ios: string;
  /** An Ionicons name, or a Material Design icon for glyphs Ionicons lacks. */
  android:
    | ComponentProps<typeof Ionicons>["name"]
    | { material: ComponentProps<typeof MaterialDesignIcons>["name"] };
  size?: number;
  weight?: SymbolWeight;
  color?: ColorValue;
}) {
  const tokens = useMobileTokens();
  const tint = color ?? tokens.foreground;
  return (
    <SymbolView
      name={ios as never}
      size={size}
      tintColor={tint}
      weight={weight}
      resizeMode="scaleAspectFit"
      // The Android glyph is a font character: leave it out of the label its row is read by.
      fallback={
        typeof android === "string" ? (
          <Ionicons name={android} size={size} color={tint} importantForAccessibility="no" />
        ) : (
          <MaterialDesignIcons
            name={android.material}
            size={size}
            color={tint}
            importantForAccessibility="no"
          />
        )
      }
    />
  );
}
