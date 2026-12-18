import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { signInProviders } from "@rakazo/contracts";
import {
  credentialIssue,
  MAX_PASSWORD_LENGTH,
  PASSWORD_RULES,
  passwordStrength,
  suggestEmailCorrection,
} from "@rakazo/core";
import { fetchFresh } from "@rakazo/core/query";
import { webTokensForAppearance } from "@rakazo/ui-tokens";
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import type { RefObject } from "react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ScrollViewInstance, TextInputInstance } from "react-native";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  TouchableWithoutFeedback,
  View,
} from "react-native";

import Animated from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthLanguage } from "../components/account/auth-language";
import { useWelcomeLaunch } from "../components/auth/welcome-launch";
import {
  AuthCard,
  useWelcomeLayout,
  WelcomeOptions,
  WelcomeScreen,
} from "../components/auth/welcome-screen";
import { NativeActionButton } from "../components/native/native-action-button";
import { PasskeyButton, SocialSignInButtons } from "../components/settings/social-sign-in-buttons";
import { currentApiBase } from "../lib/api/api";
import { displayApiHost, isManagedDistribution, usesCustomApiBase } from "../lib/api/endpoint";
import { loadSessionToken } from "../lib/api/session";
import { credentialIssueText, errorText } from "../lib/api/user-error";
import type { PasswordResetCapabilities } from "../lib/auth/api-auth";
import {
  passwordResetCapabilities,
  requestPasswordReset,
  sendSignInCode,
  signIn,
  signInWithCode,
  signUp,
} from "../lib/auth/api-auth";

import type { AuthMode } from "../lib/auth/auth-routing";

import { initialAuthMode } from "../lib/auth/auth-routing";

import { passkeySignInAvailable, signInWithPasskey } from "../lib/auth/passkey";

import { continueWithSso } from "../lib/auth/sso";

import { CallKeyboardContext } from "../lib/calls/call-keyboard-context";

import { hasIncomingShare } from "../lib/composer/incoming-share";

import { FORM_COLUMN_WIDTH } from "../lib/layout/adaptive-layout";

import { useResolvedAppearance } from "../lib/native/native";

import { queryClient, rpcQuery } from "../lib/query/query";

import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

const CODE_LENGTH = 6;

export default function SignIn() {
  const call = useContext(CallKeyboardContext);
  const { t } = useLingui();
  const tokens = webTokensForAppearance(useResolvedAppearance());
  const router = useRouter();
  const { mode: requestedMode } = useLocalSearchParams<{
    mode?: string | string[];
  }>();
  const [mode, setMode] = useState<AuthMode>(() => initialAuthMode(requestedMode));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [emailBlurred, setEmailBlurred] = useState(false);
  const [warnedEmail, setWarnedEmail] = useState<string | null>(null);
  const emailSuggestion = mode === "up" ? suggestEmailCorrection(email) : null;
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const formScroll = useRef<ScrollViewInstance>(null);
  const confirmationInput = useRef<TextInputInstance>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [apiBase, setApiBase] = useState(() => currentApiBase());
  const [reset, setReset] = useState<PasswordResetCapabilities | null>(null);
  const [capabilityError, setCapabilityError] = useState(false);
  const [capabilityAttempt, setCapabilityAttempt] = useState(0);
  const [resetSent, setResetSent] = useState(false);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [emailStep, setEmailStep] = useState(false);
  const { layout, beginTransition } = useWelcomeLayout(emailStep);
  useEffect(() => {
    setConfirmation("");
  }, [mode, apiBase]);
  useEffect(() => {
    setEmailStep(false);
  }, [apiBase]);
  useFocusEffect(
    useCallback(() => {
      setApiBase(currentApiBase());
    }, []),
  );
  useEffect(() => {
    void loadSessionToken().then((token) => {
      setHasSession(Boolean(token));
      setReady(true);
    });
  }, []);
  useEffect(() => {
    let active = true;
    setReset(null);
    setCapabilityError(false);
    // A code belongs to the server that sent it.
    setCodeSent(false);
    setCode("");
    void passwordResetCapabilities()
      .then((capabilities) => {
        if (!active) return;
        if (capabilities.registrationOpen === false) setMode("in");
        setReset(capabilities);
      })
      .catch(() => {
        if (active) setCapabilityError(true);
      });
    return () => {
      active = false;
    };
  }, [apiBase, capabilityAttempt]);
  useEffect(() => {
    if (resetSent || codeSent) AccessibilityInfo.announceForAccessibility(t`Check your email`);
  }, [resetSent, codeSent, t]);
  const loading = !ready || (!hasSession && !reset && !capabilityError);
  const providers = reset ? signInProviders(reset) : [];
  const codeFlow = Boolean(reset?.passwordAuth && reset.emailCode && mode !== "forgot");
  // A blank password asks for an emailed code, so code-only accounts need no toggle.
  const usingCode = codeFlow && (codeSent || !password);
  const confirmPassword = mode === "up" && !usingCode;
  const mismatch = confirmPassword && password !== confirmation;
  const strength = confirmPassword && password ? passwordStrength(password, email) : null;
  const codeStep = codeFlow && codeSent;
  const presented = Boolean(
    reset?.passwordAuth &&
      (providers.length > 0 || reset.passkeyRpId || !requestedMode) &&
      mode !== "forgot" &&
      !codeStep &&
      !resetSent,
  );
  const chooser = presented && !emailStep;
  const signupFirst = requestedMode === "up" && reset?.registrationOpen !== false;
  const { launch, onMarkLayout } = useWelcomeLaunch(loading, chooser);
  if (hasSession) return <Redirect href={hasIncomingShare() ? "/share" : "/"} />;
  const page = { flex: 1, backgroundColor: tokens.brandBackground };
  if (loading)
    return (
      <SafeAreaView edges={[]} style={page}>
        {launch}
      </SafeAreaView>
    );
  async function submit(enteredCode = code) {
    if (
      pending ||
      !reset?.passwordAuth ||
      (mode === "up" && reset.registrationOpen === false) ||
      mismatch
    )
      return;
    const issue = credentialIssue({
      email,
      password: mode === "forgot" || usingCode ? undefined : password,
    });
    if (issue) {
      setError(credentialIssueText(issue));
      return;
    }
    if (emailSuggestion && warnedEmail !== email) {
      setWarnedEmail(email);
      setEmailBlurred(true);
      AccessibilityInfo.announceForAccessibility(
        t`Did you mean ${ph({ email: emailSuggestion })}?`,
      );
      return;
    }
    // An unfinished code would spend one of the code's three attempts.
    if (codeStep && enteredCode.length !== CODE_LENGTH) return;
    setPending(true);
    setError(null);
    try {
      if (mode === "forgot") {
        if (!reset?.passwordReset || !reset.resetUrl) {
          throw new Error(t`Password recovery is not configured for this server`);
        }
        await requestPasswordReset(email.trim(), reset.resetUrl);
        setResetSent(true);
        return;
      }
      if (usingCode && !codeSent) {
        const sentFrom = apiBase;
        await sendSignInCode(email.trim());
        if (currentApiBase() !== sentFrom) return;
        setCode("");
        setCodeSent(true);
        return;
      }
      // Everything past this point saves new credentials, which deletes the unsent
      // queue a server-rejected session kept; ask first, like a sign-out does.
      if (!(await confirmUnsentSendLoss("sign-in"))) return;
      if (usingCode) {
        const trimmedEmail = email.trim();
        await signInWithCode(
          trimmedEmail,
          enteredCode,
          // Only used when this creates the account.
          mode === "up" ? name.trim() || trimmedEmail.split("@")[0] || "User" : undefined,
        );
      } else if (mode === "up") {
        const trimmedEmail = email.trim();
        const result = await signUp(
          trimmedEmail,
          password,
          name.trim() || trimmedEmail.split("@")[0] || "User",
        );
        if (result.verificationRequired) {
          setResetSent(true);
          return;
        }
      } else {
        await signIn(email.trim(), password);
      }
      await openApp();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      setPending(false);
    }
  }
  // Any sign-in can create the account (a code, SSO), so ask the server rather than the form.
  async function openApp() {
    if (hasIncomingShare()) return router.replace("/share");
    const me = await fetchFresh(queryClient, rpcQuery("me")).catch(() => null);
    router.replace(me?.needsSignupSurvey ? "/signup-survey" : "/");
  }
  function openEmail(next: "in" | "up") {
    setError(null);
    setMode(next);
    beginTransition();
    setEmailStep(true);
  }
  function startPasskey() {
    void externalSignIn("passkey");
  }
  async function externalSignIn(method: "passkey" | (typeof providers)[number]) {
    if (pending || !reset) return;
    setPending(true);
    setError(null);
    try {
      let options = reset;
      if (method === "passkey" && !(await passkeySignInAvailable(options))) {
        // A server may enable mobile passkeys while the welcome screen is still open.
        if (apiBase !== currentApiBase()) return;
        options = await passwordResetCapabilities();
        if (apiBase !== currentApiBase()) return;
        if (!options.passwordAuth || !(await passkeySignInAvailable(options))) {
          setError(t`Passkey sign-in is unavailable here. Please use another sign-in method.`);
          return;
        }
      }
      // Only ask about the kept queue when a sign-in can actually proceed.
      if (apiBase !== currentApiBase() || !(await confirmUnsentSendLoss("sign-in"))) return;
      if (apiBase !== currentApiBase()) return;
      const signedIn =
        method === "passkey"
          ? await signInWithPasskey(options)
          : await continueWithSso("sign-in", method.id);
      if (signedIn) await openApp();
    } catch (err) {
      setError(errorText(err, t`Could not continue`));
    } finally {
      setPending(false);
    }
  }
  const managedDistribution = isManagedDistribution();
  const custom = usesCustomApiBase(apiBase);
  // Inside the card, fields take the page color: the muted fill matches the card.
  const fieldBackground = presented ? tokens.brandBackground : tokens.muted;
  return (
    <SafeAreaView edges={chooser ? ["bottom"] : undefined} style={page}>
      {launch}
      <KeyboardAvoidingView
        enabled={!call}
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <View style={{ flex: 1 }}>
            <Animated.ScrollView
              layout={layout}
              ref={formScroll}
              onContentSizeChange={() => {
                if (chooser && error) formScroll.current?.scrollToEnd({ animated: false });
              }}
              contentInsetAdjustmentBehavior="never"
              contentContainerStyle={
                chooser
                  ? { flexGrow: 1 }
                  : {
                      flexGrow: 1,
                      justifyContent: "center",
                      width: "100%",
                      maxWidth: FORM_COLUMN_WIDTH,
                      alignSelf: "center",
                      paddingHorizontal: 22,
                      paddingVertical: 20,
                    }
              }
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
            >
              <AuthCard
                onMarkLayout={onMarkLayout}
                layout={layout}
                presented={presented}
                welcome={chooser}
                onBack={() => {
                  setError(null);
                  beginTransition();
                  setEmailStep(false);
                }}
              >
                {!chooser ? (
                  <>
                    <Text
                      accessibilityRole="header"
                      style={{
                        color: tokens.foreground,
                        fontSize: 32,
                        letterSpacing: -0.8,
                        fontWeight: "500",
                        textAlign: "center",
                      }}
                    >
                      {resetSent || codeStep
                        ? t`Check your email`
                        : presented && mode === "in"
                          ? t`Welcome back`
                          : presented && mode === "up"
                            ? t`Create your account`
                            : mode === "in"
                              ? t`Sign in to Taskilo`
                              : mode === "up"
                                ? t`Sign up for Taskilo`
                                : t`Reset your password`}
                    </Text>
                    {!resetSent && mode !== "forgot" ? <AuthLanguage disabled={pending} /> : null}
                  </>
                ) : null}
                {resetSent ? (
                  <View style={{ alignItems: "center", marginTop: 28 }}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        setMode("in");
                        setResetSent(false);
                        setCodeSent(false);
                      }}
                    >
                      <Text style={{ color: tokens.brandAccent, fontSize: 15, fontWeight: "600" }}>
                        {t`Back to sign in`}
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    {capabilityError ? (
                      <View accessibilityRole="alert">
                        <Text style={{ color: tokens.destructive }}>
                          {t`Could not load sign-in options`}
                        </Text>
                        <NativeActionButton
                          label={t`Retry`}
                          tone="brand"
                          onPress={() => setCapabilityAttempt((value) => value + 1)}
                        />
                      </View>
                    ) : !reset ? (
                      <ActivityIndicator
                        color={tokens.mutedForeground}
                        accessibilityLabel={t`Loading…`}
                        style={{ marginTop: 16 }}
                      />
                    ) : null}
                    {!reset?.passwordAuth && mode !== "forgot" ? (
                      <SocialSignInButtons
                        providers={providers}
                        disabled={pending}
                        onPress={(providerId) => {
                          const provider = providers.find((item) => item.id === providerId);
                          if (provider) void externalSignIn(provider);
                        }}
                      />
                    ) : null}
                    {error && !reset?.passwordAuth ? (
                      <Text
                        accessibilityRole="alert"
                        style={{ color: tokens.destructive, marginTop: 12 }}
                      >
                        {error}
                      </Text>
                    ) : null}
                    {reset?.passwordAuth && codeStep ? (
                      <>
                        <TextInput
                          accessibilityLabel={t`Code`}
                          autoComplete="one-time-code"
                          autoFocus
                          keyboardType="number-pad"
                          maxLength={CODE_LENGTH}
                          placeholder={t`Code`}
                          placeholderTextColor={tokens.mutedForeground}
                          textContentType="oneTimeCode"
                          value={code}
                          onChangeText={(value) => {
                            const digits = value.replace(/\D/g, "").slice(0, CODE_LENGTH);
                            setCode(digits);
                            // iOS offers the code from Mail; a complete code signs in at once.
                            if (digits.length === CODE_LENGTH) void submit(digits);
                          }}
                          onSubmitEditing={() => void submit()}
                          style={{
                            marginTop: 28,
                            backgroundColor: fieldBackground,
                            borderRadius: 13,
                            padding: 16,
                            color: tokens.foreground,
                          }}
                        />
                        {error ? (
                          <Text style={{ color: tokens.destructive, marginTop: 12 }}>{error}</Text>
                        ) : null}
                        <NativeActionButton
                          disabled={pending || code.length < CODE_LENGTH}
                          label={pending ? t`Working…` : t`Continue`}
                          tone="brand"
                          onPress={() => void submit()}
                          style={{ marginTop: 16 }}
                        />
                        <NativeActionButton
                          label={t`Back`}
                          prominence="quiet"
                          disabled={pending}
                          onPress={() => {
                            setCodeSent(false);
                            setCode("");
                            setError(null);
                          }}
                          style={{ alignSelf: "center", marginTop: 16 }}
                        />
                      </>
                    ) : chooser ? (
                      <>
                        <WelcomeScreen
                          providers={providers}
                          disabled={pending}
                          onEmail={() => openEmail(signupFirst ? "up" : "in")}
                          onPasskey={startPasskey}
                          onPress={(providerId) => {
                            const provider = providers.find((item) => item.id === providerId);
                            if (provider) void externalSignIn(provider);
                          }}
                        >
                          {error ? (
                            <Text
                              accessibilityRole="alert"
                              style={{
                                color: tokens.destructive,
                                marginTop: 12,
                                textAlign: "center",
                              }}
                            >
                              {error}
                            </Text>
                          ) : null}
                          {reset?.registrationOpen !== false ? (
                            <Pressable
                              accessibilityRole="button"
                              disabled={pending}
                              onPress={() => openEmail(signupFirst ? "in" : "up")}
                              style={{
                                alignSelf: "center",
                                justifyContent: "center",
                                minHeight: 44,
                              }}
                            >
                              <Text
                                style={{
                                  color: tokens.brandAccent,
                                  fontSize: 17,
                                  fontWeight: "600",
                                }}
                              >
                                {signupFirst ? t`Sign in` : t`Create an account`}
                              </Text>
                            </Pressable>
                          ) : null}
                        </WelcomeScreen>
                        <WelcomeOptions
                          disabled={pending}
                          pairing={!managedDistribution || !!reset?.phonePairing}
                          allowServer={!managedDistribution}
                          currentHost={custom ? displayApiHost(apiBase) : undefined}
                          onPair={() => router.push("/pair")}
                        />
                      </>
                    ) : reset?.passwordAuth ? (
                      <>
                        {mode === "up" ? (
                          <TextInput
                            autoComplete="name"
                            placeholder={t`Name`}
                            placeholderTextColor={tokens.mutedForeground}
                            value={name}
                            onChangeText={setName}
                            style={{
                              marginTop: presented ? 20 : 28,
                              backgroundColor: fieldBackground,
                              borderRadius: 13,
                              padding: 16,
                              color: tokens.foreground,
                            }}
                          />
                        ) : null}
                        <TextInput
                          autoCapitalize="none"
                          autoComplete="email"
                          keyboardType="email-address"
                          placeholder={t`Email`}
                          placeholderTextColor={tokens.mutedForeground}
                          value={email}
                          onChangeText={(value) => {
                            setEmail(value);
                            setEmailBlurred(false);
                          }}
                          onBlur={() => setEmailBlurred(true)}
                          style={{
                            marginTop: mode === "up" ? 12 : presented ? 20 : 28,
                            backgroundColor: fieldBackground,
                            borderRadius: 13,
                            padding: 16,
                            color: tokens.foreground,
                          }}
                        />
                        {emailSuggestion && emailBlurred ? (
                          <Pressable
                            accessibilityRole="button"
                            hitSlop={8}
                            onPress={() => setEmail(emailSuggestion)}
                            style={{ marginTop: 8, paddingHorizontal: 4 }}
                          >
                            <Text style={{ color: tokens.warning, fontSize: 14 }}>
                              {t`Did you mean ${ph({ email: emailSuggestion })}?`}
                            </Text>
                          </Pressable>
                        ) : null}
                        {mode !== "forgot" ? (
                          <>
                            <AuthPasswordInput
                              key={`${mode}:${apiBase}`}
                              background={fieldBackground}
                              kind={mode === "up" ? "new" : "current"}
                              value={password}
                              onChangeText={(value) => {
                                setPassword(value);
                                if (!value) setConfirmation("");
                              }}
                              next={confirmPassword}
                              onSubmitEditing={() =>
                                confirmPassword ? confirmationInput.current?.focus() : void submit()
                              }
                            />
                            {strength ? (
                              <Text
                                accessibilityLiveRegion="polite"
                                style={{
                                  marginTop: 6,
                                  color:
                                    strength === "weak"
                                      ? tokens.destructive
                                      : strength === "medium"
                                        ? tokens.warning
                                        : tokens.success,
                                }}
                              >
                                {strength === "weak"
                                  ? t`Weak`
                                  : strength === "medium"
                                    ? t`Medium`
                                    : t`Strong`}
                              </Text>
                            ) : null}
                            {confirmPassword ? (
                              <AuthPasswordInput
                                key={`confirm:${apiBase}`}
                                inputRef={confirmationInput}
                                background={fieldBackground}
                                kind="confirm"
                                value={confirmation}
                                onChangeText={setConfirmation}
                                onSubmitEditing={() => void submit()}
                              />
                            ) : null}
                            {confirmPassword && confirmation ? (
                              <Text
                                accessibilityLiveRegion="polite"
                                style={{
                                  marginTop: 6,
                                  color: mismatch ? tokens.destructive : tokens.success,
                                }}
                              >
                                {mismatch ? t`Passwords do not match` : t`Passwords match`}
                              </Text>
                            ) : null}
                          </>
                        ) : null}
                        {error ? (
                          <Text style={{ color: tokens.destructive, marginTop: 12 }}>{error}</Text>
                        ) : null}
                        <NativeActionButton
                          disabled={pending || mismatch}
                          tone="brand"
                          label={
                            pending
                              ? t`Working…`
                              : usingCode
                                ? t`Continue`
                                : mode === "in"
                                  ? t`Sign in`
                                  : mode === "up"
                                    ? t`Sign up`
                                    : t`Send reset link`
                          }
                          onPress={() => void submit()}
                          style={{ marginTop: 16 }}
                        />
                        {mode === "in" && !presented ? (
                          <View style={{ marginTop: 24 }}>
                            <PasskeyButton disabled={pending} onPress={startPasskey} />
                          </View>
                        ) : null}
                        {mode === "in" && reset?.passwordReset && reset.resetUrl ? (
                          <Pressable
                            accessibilityRole="button"
                            hitSlop={8}
                            onPress={() => {
                              setMode("forgot");
                              setError(null);
                            }}
                            style={{ alignSelf: "center", marginTop: 16 }}
                          >
                            <Text
                              style={{
                                color: tokens.brandAccent,
                                fontSize: 14,
                                fontWeight: "600",
                              }}
                            >
                              {t`Forgot password?`}
                            </Text>
                          </Pressable>
                        ) : null}
                        {reset.registrationOpen !== false || mode === "forgot" ? (
                          <View
                            style={{
                              flexDirection: "row",
                              justifyContent: "center",
                              alignItems: "center",
                              marginTop: 24,
                            }}
                          >
                            <Text style={{ color: tokens.mutedForeground, fontSize: 15 }}>
                              {mode === "in"
                                ? t`Don’t have an account?`
                                : mode === "up"
                                  ? t`Already have an account?`
                                  : ""}
                            </Text>
                            <Pressable
                              accessibilityRole="button"
                              hitSlop={8}
                              onPress={() => {
                                setMode((current) => (current === "in" ? "up" : "in"));
                                setError(null);
                              }}
                              style={{ marginLeft: 5 }}
                            >
                              <Text
                                style={{
                                  color: tokens.brandAccent,
                                  fontSize: 15,
                                  fontWeight: "600",
                                }}
                              >
                                {mode === "in"
                                  ? t`Sign up`
                                  : mode === "up"
                                    ? t`Sign in`
                                    : t`Back to sign in`}
                              </Text>
                            </Pressable>
                          </View>
                        ) : null}
                      </>
                    ) : null}
                  </>
                )}
              </AuthCard>
            </Animated.ScrollView>
            {!chooser ? (
              <View>
                {mode !== "forgot" &&
                !emailStep &&
                !codeStep &&
                !resetSent &&
                (!managedDistribution || reset?.phonePairing) ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={pending}
                    onPress={() => router.push("/pair")}
                    style={{
                      minHeight: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      paddingHorizontal: 24,
                    }}
                  >
                    <Text
                      style={{
                        color: tokens.foreground,
                        fontSize: 16,
                        fontWeight: "600",
                        textAlign: "center",
                      }}
                    >{t`Pair with computer`}</Text>
                  </Pressable>
                ) : null}
                {!managedDistribution && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      custom
                        ? t`Custom server ${ph({ host: displayApiHost(apiBase) })}`
                        : t`Use a custom server`
                    }
                    disabled={pending}
                    onPress={() => router.push("/server")}
                    style={{
                      alignItems: "center",
                      paddingHorizontal: 24,
                      paddingBottom: 12,
                      minHeight: 44,
                      paddingTop: 8,
                      justifyContent: "center",
                    }}
                  >
                    {custom ? (
                      <>
                        <Text style={{ color: tokens.mutedForeground, fontSize: 12 }}>
                          {t`Custom server`}
                        </Text>
                        <Text style={{ color: tokens.mutedForeground, fontSize: 13, marginTop: 2 }}>
                          {displayApiHost(apiBase)}
                        </Text>
                      </>
                    ) : (
                      <Text style={{ color: tokens.mutedForeground, fontSize: 13 }}>
                        {t`Use a custom server`}
                      </Text>
                    )}
                  </Pressable>
                )}
              </View>
            ) : null}
          </View>
        </TouchableWithoutFeedback>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function AuthPasswordInput({
  kind,
  inputRef,
  background,
  value,
  onChangeText,
  onSubmitEditing,
  next,
}: {
  kind: "new" | "current" | "confirm";
  inputRef?: RefObject<TextInputInstance | null>;
  background: string;
  value: string;
  onChangeText: (value: string) => void;
  onSubmitEditing: () => void;
  next?: boolean;
}) {
  const { t } = useLingui();
  const tokens = webTokensForAppearance(useResolvedAppearance());
  const [visible, setVisible] = useState(false);
  const label = kind === "confirm" ? t`Confirm password` : t`Password`;
  return (
    <View
      style={{
        marginTop: 12,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: background,
        borderRadius: 13,
      }}
    >
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        autoComplete={kind === "current" ? "current-password" : "new-password"}
        textContentType={kind === "current" ? "password" : "newPassword"}
        passwordRules={kind === "current" ? undefined : PASSWORD_RULES}
        maxLength={MAX_PASSWORD_LENGTH}
        placeholder={label}
        placeholderTextColor={tokens.mutedForeground}
        returnKeyType={next ? "next" : "go"}
        submitBehavior={next ? "submit" : "blurAndSubmit"}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={!visible}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        style={{ flex: 1, minWidth: 0, padding: 16, color: tokens.foreground }}
      />
      <NativeActionButton
        accessibilityLabel={
          kind === "confirm"
            ? visible
              ? t`Hide confirmation`
              : t`Show confirmation`
            : visible
              ? t`Hide password`
              : t`Show password`
        }
        icon={{
          ios: visible ? "eye.slash" : "eye",
          android: visible ? "eye-off-outline" : "eye-outline",
        }}
        prominence="quiet"
        onPress={() => setVisible(!visible)}
        style={{ alignSelf: "center", minWidth: 44, minHeight: 44, marginRight: 4 }}
      />
    </View>
  );
}
