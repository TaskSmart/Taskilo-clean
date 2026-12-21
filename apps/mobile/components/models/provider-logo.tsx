/// <reference types="expo/types/metro-require" />
import type { ModelIdentity } from "@rakazo/core";
import type { ImageSourcePropType } from "react-native";
import { Image } from "react-native";
import { modelLogoAsset } from "../../lib/models/model-logo";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

// Metro indexes the bundled PNGs at build time. An asset id from the server
// can only select a file in this catalog.
const logos = require.context("../../../../packages/brand/assets/provider-logos", false, /\.png$/);
const logoKeys = new Set(logos.keys());
export function providerLogoSource(asset?: string | null): ImageSourcePropType | undefined {
  const key = `./${asset}.png`;
  return asset && logoKeys.has(key) ? logos<ImageSourcePropType>(key) : undefined;
}

const fallbackSymbols = {
  model: { ios: "cpu", android: "hardware-chip-outline" },
  server: { ios: "server.rack", android: "server-outline" },
  message: { ios: "bubble", android: "chatbubble-outline" },
} as const;

export function ProviderLogo({
  asset,
  fallback = "server",
  size = 16,
}: {
  asset?: string | null;
  fallback?: keyof typeof fallbackSymbols;
  size?: number;
}) {
  const { foreground } = useMobileTokens();
  const source = providerLogoSource(asset);
  if (!source)
    return <NativeSymbol {...fallbackSymbols[fallback]} size={size} color={foreground} />;
  return (
    <Image
      accessible={false}
      source={source}
      resizeMode="contain"
      style={{
        width: size,
        height: size,
        tintColor: asset?.endsWith("-color") ? undefined : foreground,
      }}
    />
  );
}

export function ModelIdentityLogo({ model }: { model: ModelIdentity }) {
  return <ProviderLogo asset={modelLogoAsset(model)} fallback="model" />;
}
