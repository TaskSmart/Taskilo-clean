import { isIdentityConfirmationRequired, runWithIdentityConfirmation } from "@rakazo/contracts";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Text, View } from "react-native";
import {
  ACCOUNT_ARCHIVE_MAX_BYTES,
  accountArchiveAvailable,
  downloadAccountArchive,
  releasePickedAccountArchive,
  uploadAccountArchive,
} from "../lib/account-archive";
import type { ApiRequestContext } from "../lib/api/api";
import {
  captureApiRequestContext,
  currentApiBase,
  currentApiEndpointGeneration,
  currentSpaceSelectionGeneration,
  rpc,
  subscribeApiBase,
  subscribeSpaceSelection,
} from "../lib/api/api";
import { currentSessionGeneration, subscribeSessionGeneration } from "../lib/api/session";
import { errorText } from "../lib/api/user-error";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { IdentityConfirmation } from "./identity-confirmation";
import { NativeActionButton } from "./native/native-action-button";
import { SettingsGroup } from "./settings/settings-group";

export function AccountDataSettings() {
  const endpoint = useSyncExternalStore(subscribeApiBase, currentApiEndpointGeneration);
  const space = useSyncExternalStore(subscribeSpaceSelection, currentSpaceSelectionGeneration);
  const session = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  return <AccountDataControls key={`${endpoint}:${space}:${session}`} />;
}

type Operation = {
  controller: AbortController;
  isCurrent: () => boolean;
  phase: "export" | "import" | "picker" | "share";
};
type Confirmation = {
  context: ApiRequestContext;
  operation: Operation;
  resolve: (confirmed: boolean) => void;
};

function AccountDataControls() {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const available = accountArchiveAvailable();

  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const alive = useRef(false);
  const active = useRef<Operation | null>(null);
  const prompt = useRef<Confirmation | null>(null);
  const settle = (confirmed: boolean) => {
    const previous = prompt.current;
    prompt.current = null;
    if (alive.current) setConfirmation(null);
    previous?.resolve(confirmed);
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  useEffect(() => {
    alive.current = true;
    const listener = AppState.addEventListener("change", (state) => {
      const operation = active.current;
      if (
        state !== "active" &&
        operation &&
        operation.phase !== "picker" &&
        operation.phase !== "share"
      )
        operation.controller.abort();
    });
    return () => {
      alive.current = false;
      active.current?.controller.abort();
      settleRef.current(false);
      listener.remove();
    };
  }, []);

  function requireCurrent(operation: Operation) {
    if (!operation.isCurrent())
      throw Object.assign(new Error(t("Could not continue")), { name: "AbortError" });
  }
  async function confirm(context: ApiRequestContext, operation: Operation): Promise<boolean> {
    requireCurrent(operation);
    settle(false);
    return new Promise<boolean>((resolve) => {
      const close = () => {
        if (prompt.current === next) settleRef.current(false);
      };
      const next: Confirmation = {
        context,
        operation,
        resolve: (value) => {
          operation.controller.signal.removeEventListener("abort", close);
          resolve(value && operation.isCurrent());
        },
      };
      prompt.current = next;
      operation.controller.signal.addEventListener("abort", close, { once: true });
      if (!operation.isCurrent()) close();
      else setConfirmation(next);
    });
  }
  const transfer = useSave({ target: { scope: "account" }, save: transferData });
  const pending = transfer.pending ? transfer.input : null;
  const run = transfer.run;
  async function transferData(kind: "export" | "import") {
    if (!alive.current || active.current || !available) return;
    const controller = new AbortController();
    const endpoint = currentApiEndpointGeneration(),
      base = currentApiBase(),
      space = currentSpaceSelectionGeneration(),
      session = currentSessionGeneration();
    const sameOwner = () =>
      alive.current &&
      endpoint === currentApiEndpointGeneration() &&
      base === currentApiBase() &&
      space === currentSpaceSelectionGeneration() &&
      session === currentSessionGeneration();
    const operation: Operation = {
      controller,
      isCurrent: () => sameOwner() && !controller.signal.aborted,
      phase: kind,
    };
    active.current = operation;

    setError(null);
    setDone(false);
    let pickedUri: string | undefined;
    try {
      const context = await captureApiRequestContext();
      requireCurrent(operation);
      if (kind === "export") {
        if (!(await Sharing.isAvailableAsync())) throw new Error(t("Could not share file"));
        requireCurrent(operation);
        const { token } = await runWithIdentityConfirmation(
          async () => {
            requireCurrent(operation);
            return rpc<{ token: string }>(
              "export/accountToken",
              {},
              { requestContext: context, signal: controller.signal },
            );
          },
          () => confirm(context, operation),
        );
        requireCurrent(operation);
        if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error(t("Could not continue"));
        const lease = await downloadAccountArchive(context, token, {
          signal: controller.signal,
          isCurrent: operation.isCurrent,
        });
        try {
          requireCurrent(operation);
          operation.phase = "share";
          await Sharing.shareAsync(lease.uri, {
            mimeType: "application/zip",
            UTI: "public.zip-archive",
            dialogTitle: t("Export data"),
          });
        } finally {
          lease.release();
        }
      } else {
        operation.phase = "picker";
        const picked = await DocumentPicker.getDocumentAsync({
          type: "*/*",
          copyToCacheDirectory: true,
          multiple: false,
        });
        const file = picked.canceled ? undefined : picked.assets[0];
        if (file?.uri.startsWith("file:///")) pickedUri = file.uri;
        requireCurrent(operation);
        if (picked.canceled) return;
        if (
          !file?.uri.startsWith("file:///") ||
          (file.size !== undefined &&
            (!Number.isSafeInteger(file.size) ||
              file.size <= 0 ||
              file.size > ACCOUNT_ARCHIVE_MAX_BYTES))
        )
          throw new Error(t("Account archives must be ZIP files up to 4 GiB."));
        operation.phase = "import";
        await uploadAccountArchive(context, file.uri, {
          signal: controller.signal,
          isCurrent: operation.isCurrent,
        });
        requireCurrent(operation);
        // The inbox reloads its Space navigation on focus; preserve the current selection.
        setDone(true);
      }
    } catch (cause) {
      if (operation.isCurrent() && !isIdentityConfirmationRequired(cause))
        setError(errorText(cause, t("Could not continue")));
    } finally {
      if (pickedUri) releasePickedAccountArchive(pickedUri);
      if (active.current === operation) active.current = null;
    }
  }
  return (
    <>
      <SettingsGroup
        label={t("Your data")}
        footer={!available ? t("Update the app to export or import account data.") : undefined}
      >
        <View style={{ padding: 16, gap: 12 }}>
          <NativeActionButton
            label={t("Export data")}
            disabled={!available || pending !== null}
            busy={pending === "export"}
            onPress={() => void run("export")}
          />
          <NativeActionButton
            label={t("Import data")}
            disabled={!available || pending !== null}
            busy={pending === "import"}
            onPress={() => void run("import")}
          />
          {pending ? (
            <NativeActionButton
              label={t("Cancel")}
              prominence="secondary"
              onPress={() => active.current?.controller.abort()}
            />
          ) : null}
          {done ? (
            <Text accessibilityLiveRegion="polite" style={{ color: tokens.foreground }}>
              {t("Done")}
            </Text>
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
              {error}
            </Text>
          ) : null}
        </View>
      </SettingsGroup>
      {confirmation ? (
        <IdentityConfirmation
          context={confirmation.context}
          signal={confirmation.operation.controller.signal}
          isCurrent={confirmation.operation.isCurrent}
          onResult={settle}
        />
      ) : null}
    </>
  );
}
