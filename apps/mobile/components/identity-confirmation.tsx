import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { AccountSecurity } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";
import { AppState, Modal, ScrollView, Text, TextInput } from "react-native";
import type { ApiRequestContext } from "../lib/api/api";
import { confirmIdentity, fetchAccountSecurity, requestIdentityCode } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import { continueWithSso } from "../lib/auth/sso";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { NativeActionButton } from "./native/native-action-button";

export function IdentityConfirmation({
  context,
  signal,
  isCurrent,
  onResult,
}: {
  context: ApiRequestContext;
  signal: AbortSignal;
  isCurrent: () => boolean;
  onResult: (confirmed: boolean) => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [proof, setProof] = useState("");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lifetime = useRef<{ active: boolean; controller: AbortController } | null>(null);

  const latest = useRef({ isCurrent, onResult });
  latest.current = { isCurrent, onResult };
  useTimeout(
    () => {
      const owner = lifetime.current;
      if (!owner?.active || owner.controller.signal.aborted) return;
      owner.controller.abort();
      latest.current.onResult(false);
    },
    60_000,
    signal,
  );
  useEffect(() => {
    const owner = { active: true, controller: new AbortController() };
    lifetime.current = owner;
    const close = () => {
      owner.controller.abort();
      latest.current.onResult(false);
    };
    const current = () =>
      owner.active &&
      !owner.controller.signal.aborted &&
      !signal.aborted &&
      latest.current.isCurrent();
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") close();
    });
    signal.addEventListener("abort", close, { once: true });
    if (signal.aborted || !latest.current.isCurrent()) close();
    else
      void fetchAccountSecurity({ requestContext: context, signal: owner.controller.signal })
        .then((next) => {
          if (current()) setSecurity(next);
        })
        .catch((cause) => {
          if (current()) setError(errorText(cause, t("Could not continue")));
        })
        .finally(() => {
          if (current()) setLoading(false);
        });
    return () => {
      owner.active = false;
      owner.controller.abort();
      app.remove();
      signal.removeEventListener("abort", close);
    };
  }, [context, signal, t]);

  const password = Boolean(security?.hasPassword && security.passwordChangeEnabled !== false);
  const { pending: saving, run } = useSave({
    target: { scope: "account" },
    save: async (action: (owner: NonNullable<typeof lifetime.current>) => Promise<void>) => {
      const owner = lifetime.current;
      if (
        !owner?.active ||
        owner.controller.signal.aborted ||
        signal.aborted ||
        !latest.current.isCurrent()
      )
        return;
      setError(null);
      await action(owner);
    },
    onFailed: (cause) => {
      const owner = lifetime.current;
      if (
        owner?.active &&
        !signal.aborted &&
        !owner.controller.signal.aborted &&
        latest.current.isCurrent()
      )
        setError(errorText(cause, t("Could not continue")));
    },
  });
  const pending = loading || saving;
  const inputStyle = {
    color: tokens.foreground,
    borderColor: tokens.border,
    borderWidth: 1,
    padding: 12,
    borderRadius: 8,
  };
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => onResult(false)}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: tokens.background }}
        contentContainerStyle={{ padding: 24, gap: 16 }}
      >
        <Text accessibilityRole="header" style={{ color: tokens.foreground, fontSize: 20 }}>
          {t("Confirm it's you")}
        </Text>
        {security ? (
          <>
            {password ? (
              <TextInput
                accessibilityLabel={t("Current password")}
                value={proof}
                onChangeText={setProof}
                secureTextEntry
                autoComplete="current-password"
                editable={!pending}
                style={inputStyle}
              />
            ) : (
              <>
                {security.sso ? (
                  <NativeActionButton
                    label={t("Sign in again")}
                    disabled={pending}
                    onPress={() =>
                      void run(async () => {
                        await continueWithSso("reauthenticate");
                      })
                    }
                  />
                ) : null}
                {security.emailDeletion ? (
                  <NativeActionButton
                    label={t("Send confirmation code")}
                    disabled={pending}
                    onPress={() =>
                      void run(async (owner) => {
                        await requestIdentityCode({
                          requestContext: context,
                          signal: owner.controller.signal,
                        });
                        if (
                          owner.active &&
                          !owner.controller.signal.aborted &&
                          !signal.aborted &&
                          latest.current.isCurrent()
                        )
                          setSent(true);
                      })
                    }
                  />
                ) : null}
                {sent ? (
                  <TextInput
                    accessibilityLabel={t("Confirmation code")}
                    value={proof}
                    onChangeText={(value) => setProof(value.replace(/\D/g, ""))}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    maxLength={6}
                    editable={!pending}
                    style={inputStyle}
                  />
                ) : null}
              </>
            )}
            <NativeActionButton
              label={t("Confirm")}
              disabled={pending || (password ? !proof : !sent || proof.length !== 6)}
              onPress={() => {
                if (pending) return;
                const input = password ? { password: proof } : { code: proof };
                setProof("");
                void run(async (owner) => {
                  await confirmIdentity(input, {
                    requestContext: context,
                    signal: owner.controller.signal,
                  });
                  if (
                    owner.active &&
                    !owner.controller.signal.aborted &&
                    !signal.aborted &&
                    latest.current.isCurrent()
                  )
                    latest.current.onResult(true);
                });
              }}
            />
          </>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error}
          </Text>
        ) : null}
        <NativeActionButton
          label={t("Cancel")}
          prominence="secondary"
          onPress={() => onResult(false)}
        />
      </ScrollView>
    </Modal>
  );
}
