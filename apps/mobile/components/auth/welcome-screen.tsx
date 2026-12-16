import { useLingui } from "@lingui/react/macro";
import { typeScale } from "@rakazo/ui-tokens";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";
import appMark from "../../assets/adaptive-icon.png";
import { passwordResetCapabilities } from "../../lib/auth/api-auth";
import { explicitSignInRoute } from "../../lib/auth/auth-routing";
import { useMobileTokens } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";

const markEntrance = FadeIn.duration(240).reduceMotion(ReduceMotion.System);

export function WelcomeScreen({ apiBase }: { apiBase: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const [registrationOpen, setRegistrationOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void passwordResetCapabilities().then(
      (capabilities) => {
        if (active) setRegistrationOpen(capabilities.registrationOpen !== false);
      },
      () => {
        if (active) setRegistrationOpen(true);
      },
    );
    return () => {
      active = false;
    };
  }, [apiBase]);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: tokens.background }]}>
      <ScrollView contentContainerStyle={styles.position}>
        <View style={styles.content}>
          <Animated.View
            entering={markEntrance}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Image source={appMark} style={styles.mark} resizeMode="contain" accessible={false} />
          </Animated.View>
          <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
            {t`Welcome to Taskilo`}
          </Text>
          <Text style={[styles.description, { color: tokens.mutedForeground }]}>
            {t`Give a bot a task and follow its progress.`}
          </Text>
          <View style={styles.actions}>
            {registrationOpen && (
              <NativeActionButton
                label={t`Create an account`}
                onPress={() => router.replace("/sign-in")}
                fill
              />
            )}
            <NativeActionButton
              label={t`Sign in`}
              prominence={registrationOpen ? "secondary" : "primary"}
              onPress={() => router.replace(explicitSignInRoute)}
              fill
            />
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  position: { flexGrow: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  content: { width: "100%", maxWidth: 360, alignItems: "center" },
  mark: { width: 138, height: 138, marginBottom: 12 },
  title: { ...typeScale.title, fontSize: 32, lineHeight: 38, textAlign: "center" },
  description: { ...typeScale.body, marginTop: 16, textAlign: "center", maxWidth: 300 },
  actions: { width: "100%", gap: 10, marginTop: 30 },
});
