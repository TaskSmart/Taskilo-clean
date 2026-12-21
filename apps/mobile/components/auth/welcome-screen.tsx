import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { typeScale, webTokensForAppearance } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { FORM_COLUMN_WIDTH } from "../../lib/layout/adaptive-layout";
import { useResolvedAppearance } from "../../lib/native/native";
import { AuthLanguage } from "../account/auth-language";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";

import { LivingMark } from "./living-mark";
import { useWelcomeGeometry } from "./welcome-launch";

const duration = 460;

function reveal(delay: number) {
  return FadeInDown.withInitialValues({ transform: [{ translateY: 12 }] })
    .delay(delay)
    .duration(240)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.System);
}

const formEntrance = reveal(235);
// Let the speech-bubble tail clear the headline before the text appears.
const titleEntrance = reveal(640);
const actionsEntrance = reveal(700);
const secondaryEntrance = reveal(760);

const panelExit = FadeOut.duration(100).reduceMotion(ReduceMotion.System);
const panelLayout = LinearTransition.duration(duration)
  .easing(Easing.bezier(0.76, 0, 0.24, 1))
  .reduceMotion(ReduceMotion.System);

// Limit layout animation to panel changes. Keyboard and validation updates
// should settle immediately, even when the user stays on the email form.
export function useWelcomeLayout(emailStep: boolean) {
  const reduced = useReducedMotion();
  const [moving, setMoving] = useState(false);
  useTimeout(() => setMoving(false), moving ? duration : null, emailStep);
  return {
    layout: moving ? panelLayout : undefined,
    beginTransition: useCallback(() => setMoving(!reduced), [reduced]),
  };
}

type LaunchTarget = {
  onMarkLayout?: (event: LayoutChangeEvent) => void;
};

export function AuthCard({
  onMarkLayout,
  welcome,
  presented,
  layout,
  onBack,
  disabled,
  children,
}: LaunchTarget & {
  welcome: boolean;
  presented: boolean;
  layout: typeof panelLayout | undefined;
  onBack: () => void;
  disabled: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const tokens = webTokensForAppearance(useResolvedAppearance());
  return (
    <Animated.View layout={layout} style={welcome ? { flexGrow: 1 } : undefined}>
      {presented && !welcome ? (
        <Animated.View entering={formEntrance}>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={onBack}
            disabled={disabled}
            accessibilityLabel={t`Back`}
            style={{
              alignSelf: "flex-start",
              alignItems: "center",
              justifyContent: "center",
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: tokens.muted,
              marginBottom: 12,
            }}
          >
            <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
              <Path
                d="M15 6 9 12l6 6"
                stroke={tokens.foreground}
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Pressable>
        </Animated.View>
      ) : null}
      <AuthMark welcome={welcome} onMarkLayout={onMarkLayout} />
      <Animated.View
        style={
          welcome
            ? {
                paddingHorizontal: 16,
                paddingTop: 12,
                paddingBottom: 18,
                width: "100%",
                maxWidth: FORM_COLUMN_WIDTH,
                alignSelf: "center",
              }
            : undefined
        }
        key={welcome ? "welcome" : "form"}
        exiting={welcome ? panelExit : undefined}
        entering={presented && !welcome ? formEntrance : undefined}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

function AuthMark({ welcome, onMarkLayout }: { welcome: boolean } & LaunchTarget) {
  const { height } = useWindowDimensions();
  const [panelHeight, setPanelHeight] = useState(0);
  const { size, center } = useWelcomeGeometry(panelHeight);
  const imageSize = welcome ? size : 43;
  return (
    <Animated.View
      layout={panelLayout}
      onLayout={
        welcome
          ? (event) => {
              setPanelHeight(event.nativeEvent.layout.height);
              onMarkLayout?.(event);
            }
          : undefined
      }
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        alignItems: "center",
        justifyContent: "center",
        ...(welcome
          ? {
              flexGrow: 1,
              minHeight: Math.round(height * 0.27),
              maxHeight: Math.round(height * 0.6),
            }
          : { height: 60 }),
      }}
    >
      <Animated.View
        layout={panelLayout}
        style={{
          position: "absolute",
          top: (welcome ? center : 30) - imageSize / 2,
          opacity: onMarkLayout ? 0 : 1,
          width: imageSize,
          height: imageSize,
        }}
      >
        <LivingMark expanded={welcome} active={welcome && !onMarkLayout} size={imageSize} />
      </Animated.View>
    </Animated.View>
  );
}

export function WelcomeScreen({ disabled, onSignIn }: { disabled: boolean; onSignIn: () => void }) {
  const { t } = useLingui();
  const { fontScale } = useWindowDimensions();
  const tokens = webTokensForAppearance(useResolvedAppearance());
  return (
    <>
      <Animated.View entering={titleEntrance} style={{ alignItems: "center", gap: 10 }}>
        <Text
          accessibilityRole="header"
          style={{
            ...typeScale.body,
            fontSize: 30,
            lineHeight: 36,
            fontWeight: "700",
            letterSpacing: -0.7,
            color: tokens.foreground,
            textAlign: "center",
          }}
        >
          {t`Welcome to Taskilo`}
        </Text>
        <Text
          numberOfLines={fontScale > 1 ? undefined : 1}
          adjustsFontSizeToFit={fontScale <= 1}
          minimumFontScale={0.8}
          style={{
            ...typeScale.body,
            alignSelf: "stretch",
            textAlign: "center",
            color: tokens.mutedForeground,
            fontWeight: "400",
          }}
        >
          {t`Give a bot a task and follow its progress.`}
        </Text>
      </Animated.View>
      <Animated.View entering={actionsEntrance} style={{ marginTop: 26, marginBottom: 8 }}>
        <NativeActionButton
          label={t`Sign in to Taskilo`}
          onPress={onSignIn}
          disabled={disabled}
          fill
        />
      </Animated.View>
    </>
  );
}

export function WelcomeOptions({
  disabled,
  pairing,
  allowServer,
  currentHost,
  onPair,
}: {
  disabled: boolean;
  pairing: boolean;
  allowServer: boolean;
  currentHost?: string;
  onPair: () => void;
}) {
  const { t } = useLingui();
  const tokens = webTokensForAppearance(useResolvedAppearance());
  const subtitle = allowServer ? (currentHost ?? t`or use a custom server`) : undefined;
  return (
    <Animated.View
      entering={secondaryEntrance}
      style={{
        borderRadius: 13,
        paddingHorizontal: 14,
        marginTop: 6,
        marginBottom: 6,
      }}
    >
      {pairing ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Pair with computer`}
          accessibilityHint={subtitle}
          disabled={disabled}
          onPress={onPair}
          style={({ pressed }) => ({
            flexDirection: "row",
            gap: 8,
            justifyContent: "center",
            alignItems: "center",
            paddingVertical: 7,
            minHeight: 52,
            borderBottomWidth: 0.5,
            borderBottomColor: tokens.border,
            opacity: pressed || disabled ? 0.55 : 1,
          })}
        >
          <NativeSymbol ios="viewfinder" android="scan-outline" size={22} />
          <View style={{ flexShrink: 1, alignItems: "center" }}>
            <Text
              style={{ color: tokens.foreground, fontWeight: "600", fontSize: 16 }}
            >{t`Pair with computer`}</Text>
            {subtitle ? (
              <Text style={{ color: tokens.mutedForeground, fontSize: 14 }}>{subtitle}</Text>
            ) : null}
          </View>
        </Pressable>
      ) : null}
      <AuthLanguage disabled={disabled} showIcon />
    </Animated.View>
  );
}
