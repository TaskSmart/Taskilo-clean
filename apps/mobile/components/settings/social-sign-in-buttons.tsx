import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { SignInProvider } from "@rakazo/contracts";
import { signInProviderGroups } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useMobileTokens, useResolvedAppearance } from "../../lib/native/native";
import { NativeProviderButton } from "../native/native-provider-button";

export function SocialSignInButtons({
  providers,
  disabled,
  onPress,
  onPasskey,
}: {
  providers: SignInProvider[];
  disabled?: boolean;
  onPress: (providerId: string) => void;
  onPasskey?: () => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const scheme = useResolvedAppearance();
  const { width } = useWindowDimensions();
  if (providers.length === 0 && !onPasskey) return null;
  const { primary, secondary } = signInProviderGroups(providers);
  const row = primary.length === 2 && width >= 360;
  const dark = scheme === "dark";
  const gap = 10;
  return (
    <View style={{ marginTop: 16 }}>
      <View style={{ gap }}>
        {primary.length > 0 ? (
          <View style={{ flexDirection: row ? "row" : "column", gap }}>
            {primary.map((provider) => (
              <NativeProviderButton
                key={provider.id}
                provider={provider}
                disabled={disabled}
                dark={dark}
                onPress={() => onPress(provider.id)}
                fill={!row}
              >
                <Choice
                  label={t`Continue with ${ph({ name: provider.name })}`}
                  compact={row && !!provider.presentation?.mark}
                  disabled={disabled}
                  onPress={() => onPress(provider.id)}
                  fill={!row}
                  style={providerStyle(provider.presentation?.variant, tokens)}
                  mark={
                    provider.presentation?.mark ? (
                      <Svg width={20} height={20} viewBox={provider.presentation.mark.viewBox}>
                        {provider.presentation.mark.paths.map((path) => (
                          <Path
                            key={path.d}
                            d={path.d}
                            fill={
                              path.fill ??
                              (provider.presentation?.variant === "outline"
                                ? tokens.foreground
                                : tokens.primaryForeground)
                            }
                          />
                        ))}
                      </Svg>
                    ) : null
                  }
                />
              </NativeProviderButton>
            ))}
          </View>
        ) : null}
        {onPasskey ? <PasskeyButton disabled={disabled} onPress={onPasskey} /> : null}
      </View>
      {secondary.map((provider) => (
        <Pressable
          key={provider.id}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() => onPress(provider.id)}
          style={{
            alignSelf: "center",
            maxWidth: "100%",
            minHeight: 44,
            justifyContent: "center",
            marginTop: 8,
            opacity: disabled ? 0.45 : 1,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 1,
              color: tokens.mutedForeground,
              fontSize: 14,
              fontWeight: "500",
            }}
          >
            {t`Continue with ${ph({ name: provider.name })}`}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export function PasskeyButton({ disabled, onPress }: { disabled?: boolean; onPress: () => void }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  return (
    <Choice
      label={t`Continue with passkey`}
      mark={<KeyMark color={tokens.foreground} />}
      disabled={disabled}
      onPress={onPress}
      fill
      style={providerStyle("outline", tokens)}
    />
  );
}

function providerStyle(variant: string | undefined, tokens: ReturnType<typeof useMobileTokens>) {
  return variant === "outline"
    ? {
        backgroundColor: tokens.card,
        borderColor: tokens.border,
        color: tokens.foreground,
      }
    : {
        backgroundColor: tokens.primary,
        borderColor: tokens.primary,
        color: tokens.primaryForeground,
      };
}

function Choice({
  label,
  compact,
  disabled,
  onPress,
  mark,
  fill,
  style,
}: {
  label: string;
  compact?: boolean;
  disabled?: boolean;
  onPress: () => void;
  mark: ReactNode;
  fill?: boolean;
  style: { backgroundColor: string; borderColor: string; color: string };
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: fill ? undefined : 1,
        alignSelf: fill ? "stretch" : undefined,
        minHeight: 48,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: style.borderColor,
        backgroundColor: style.backgroundColor,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingHorizontal: 16,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {mark}
      {compact ? null : (
        <Text
          style={{
            flexShrink: 1,
            textAlign: "center",
            paddingVertical: 8,
            color: style.color,
            fontSize: 17,
            fontWeight: "600",
          }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

function KeyMark({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
      <Path
        d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4M21 2l-9.6 9.6"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M7.5 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11Z" stroke={color} strokeWidth="1.8" />
    </Svg>
  );
}
