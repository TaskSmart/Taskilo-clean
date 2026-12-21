import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Text, TextInput, View } from "react-native";
import { currentApiBase } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import { passwordResetCapabilities } from "../lib/auth/api-auth";
import type { MobilePasskey } from "../lib/auth/passkey";
import {
  addPasskey,
  deletePasskey,
  listPasskeys,
  passkeysAvailable,
  renamePasskey,
} from "../lib/auth/passkey";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { NativeActionButton } from "./native/native-action-button";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";

export function PasskeySettings() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const apiBase = currentApiBase();
  const [supported, setSupported] = useState(false);
  const [keys, setKeys] = useState<MobilePasskey[]>([]);
  const [attempt, setAttempt] = useState(0);

  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<MobilePasskey | null>(null);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void passwordResetCapabilities()
        .then(async (capabilities) => {
          const available = await passkeysAvailable(capabilities);
          if (!active) return;
          setSupported(available);
          if (available) {
            const next = await listPasskeys();
            if (active) {
              setKeys(next);
              setError(null);
            }
          }
        })
        .catch((error) => {
          if (active) setError(errorText(error, t("Could not load passkeys")));
        });
      return () => {
        active = false;
      };
    }, [apiBase, attempt, t]),
  );

  const { pending, run } = useSave({
    target: { scope: "account" },
    save: (action: () => Promise<unknown>) => {
      setError(null);
      return action();
    },
    onSaved: () => {
      setRenaming(null);
      setAttempt((value) => value + 1);
    },
    onFailed: (cause) => setError(errorText(cause, t("Could not continue"))),
  });
  if (!supported) return null;
  return (
    <SettingsGroup label={t("Passkeys")}>
      <SettingsRow
        title={t("Add passkey")}
        accessibilityRole="button"
        disabled={pending}
        onPress={() => void run(addPasskey)}
      />
      {keys.map((key) => (
        <View key={key.id} style={{ padding: 16, gap: 8 }}>
          <Text style={{ color: tokens.foreground }}>{key.name?.trim() || t("Passkey")}</Text>
          {renaming?.id === key.id ? (
            <>
              <TextInput
                accessibilityLabel={t("Passkey name")}
                value={renaming.name ?? ""}
                maxLength={100}
                editable={!pending}
                onChangeText={(name) => setRenaming({ ...key, name })}
                style={{
                  color: tokens.foreground,
                  padding: 12,
                  borderColor: tokens.border,
                  borderWidth: 1,
                  borderRadius: 8,
                }}
              />
              <NativeActionButton
                label={t("Save")}
                disabled={pending || !renaming.name?.trim()}
                onPress={() => void run(() => renamePasskey(key.id, renaming.name!.trim()))}
              />
              <NativeActionButton
                label={t("Cancel")}
                prominence="quiet"
                disabled={pending}
                onPress={() => setRenaming(null)}
              />
            </>
          ) : (
            <View style={{ flexDirection: "row", gap: 12 }}>
              <NativeActionButton
                label={t("Rename")}
                prominence="quiet"
                disabled={pending}
                onPress={() => setRenaming(key)}
              />
              <NativeActionButton
                label={t("Delete")}
                prominence="quiet"
                disabled={pending}
                onPress={() =>
                  Alert.alert(t("Delete passkey?"), t("This can't be undone."), [
                    { text: t("Cancel"), style: "cancel" },
                    {
                      text: t("Delete"),
                      style: "destructive",
                      onPress: () => void run(() => deletePasskey(key.id)),
                    },
                  ])
                }
              />
            </View>
          )}
        </View>
      ))}
      {error ? (
        <View style={{ padding: 16, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error}
          </Text>
          <NativeActionButton
            label={t("Retry")}
            disabled={pending}
            onPress={() => setAttempt((value) => value + 1)}
          />
        </View>
      ) : null}
    </SettingsGroup>
  );
}
