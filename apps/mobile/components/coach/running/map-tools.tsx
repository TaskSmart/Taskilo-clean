import { useLingui } from "@lingui/react/macro";
import { View } from "react-native";
import { useMobileTokens } from "../../../lib/native/native";
import { GlassIconButton } from "../../native/glass-icon-button";

export function MapTools({
  zoom,
  fit,
  follow,
  following,
}: {
  zoom: (step: number) => void;
  fit: () => void;
  follow?: () => void;
  following?: boolean;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const style = {
    size: 44,
    color: tokens.foreground,
    fallbackStyle: { backgroundColor: tokens.card },
  };
  return (
    <View style={{ position: "absolute", right: 12, top: 12, gap: 6 }}>
      <GlassIconButton
        {...style}
        ios="plus"
        android="add"
        accessibilityLabel={t`Zoom in`}
        onPress={() => zoom(1)}
      />
      <GlassIconButton
        {...style}
        ios="minus"
        android="remove"
        accessibilityLabel={t`Zoom out`}
        onPress={() => zoom(-1)}
      />
      <GlassIconButton
        {...style}
        ios="arrow.up.left.and.arrow.down.right"
        android="expand"
        accessibilityLabel={t`Fit route`}
        onPress={fit}
      />
      {follow ? (
        <GlassIconButton
          {...style}
          ios="location.fill"
          android="locate"
          accessibilityLabel={t`Follow my position`}
          selected={following}
          onPress={follow}
        />
      ) : null}
    </View>
  );
}
