import type { BotSecretMetadata, SettingsScope, VaultStructuredForm } from "@rakazo/contracts";
import { emptyLoginFields, isSitelessAuth, vaultItemSubtitle } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { router, Stack, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { TextInputInstance } from "react-native";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { glassHeaderOptions } from "../components/native/glass-title";
import { NativeActionButton } from "../components/native/native-action-button";
import { MenuPicker } from "../components/ui/menu-picker";
import type { LoginFieldRow } from "../components/vault/login-fields-editor";
import { LoginFieldsEditor } from "../components/vault/login-fields-editor";
import { VaultStructuredFields } from "../components/vault-structured-fields";
import type { ApiRequestContext } from "../lib/api/api";
import {
  captureApiRequestContext,
  currentApiBase,
  currentSpaceSelectionGeneration,
  rpc,
  subscribeApiBase,
  subscribeSpaceSelection,
} from "../lib/api/api";
import { currentSessionGeneration, subscribeSessionGeneration } from "../lib/api/session";
import type { CredentialForm as StoredCredentialForm } from "../lib/credentials";
import { credentialSubmission } from "../lib/credentials";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import type { SaveSend } from "../lib/query/query";
import { useSave } from "../lib/query/query";

type CredentialForm = Omit<StoredCredentialForm, "fields"> & { fields?: LoginFieldRow[] };
const newLoginFields = () => emptyLoginFields().map((field, id) => ({ ...field, id }));
const emptyForm = (enhancedLogin: boolean): CredentialForm => ({
  name: "",
  origin: "",
  type: "login",
  username: "",
  headerName: "",
  value: "",
  fields: enhancedLogin ? newLoginFields() : undefined,
  otp: "",
});

export default function CredentialsScreen() {
  const { botId } = useLocalSearchParams<{ botId: string }>();
  return <CredentialsEditor botId={botId} />;
}

export function CredentialsEditor({
  botId,
  vaultScope,
  header,
  enabled = true,
  onReveal,
}: {
  botId?: string;
  vaultScope?: SettingsScope;
  header?: ReactNode;
  enabled?: boolean;
  onReveal?: (name: string) => void;
}) {
  const apiBase = useSyncExternalStore(subscribeApiBase, currentApiBase);
  const spaceGeneration = useSyncExternalStore(
    subscribeSpaceSelection,
    currentSpaceSelectionGeneration,
  );
  const [enhancedLogin, setEnhancedLogin] = useState(false);
  const sessionGeneration = useSyncExternalStore(
    subscribeSessionGeneration,
    currentSessionGeneration,
  );
  const loginInputs = useRef<(TextInputInstance | null)[]>([]);
  const requestContext = useRef<Promise<ApiRequestContext> | null>(null);
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const [credentials, setCredentials] = useState<BotSecretMetadata[]>([]);
  const [form, setForm] = useState<CredentialForm | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [labelsOnly, setLabelsOnly] = useState(false);
  const [structured, setStructured] = useState<VaultStructuredForm>({});
  type CredentialAction = { kind: "save" } | { kind: "remove"; name: string; epoch: number };
  const { pending: busy, run } = useSave({
    save: async (action: CredentialAction, send) => {
      if (action.kind === "save") return storeCredential(send);
      const epoch = action.epoch;
      if (epoch !== generation.current || !requestContext.current) return;
      setError(null);
      if (botId) await send("botSecrets/remove", { botId, name: action.name });
      else await send("vault/remove", { scope: vaultScope, name: action.name });
      if (epoch === generation.current) await refresh(epoch);
    },
    onFailed: (_, action) => {
      if (action.kind !== "save" && action.epoch !== generation.current) return;
      setError(
        action.kind === "remove"
          ? t("Could not remove the credential")
          : t("Could not save the credential"),
      );
    },
  });
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(
    async (epoch: number) => {
      const context = await requestContext.current;
      if (!context) return;
      const items = await rpc<BotSecretMetadata[]>(
        botId ? "botSecrets/list" : "vault/list",
        botId ? { botId } : { scope: vaultScope },
        { requestContext: context },
      );
      if (generation.current === epoch) setCredentials(items);
    },
    [botId, vaultScope],
  );
  useEffect(() => {
    const epoch = ++generation.current;
    requestContext.current = captureApiRequestContext();
    setEnhancedLogin(false);
    void bestEffort(
      "credentials  credentials editor",
      requestContext.current
        .then((requestContext) =>
          rpc<{ vaultLoginFieldsAvailable?: boolean }>("me", {}, { requestContext }),
        )
        .then((me) => {
          if (epoch === generation.current)
            setEnhancedLogin(me?.vaultLoginFieldsAvailable === true);
        }),
    );
    void bestEffort("credentials  credentials editor", requestContext.current);
    setForm(null);
    setStructured({});
    setLabelsOnly(false);
    setCredentials([]);
    setError(null);
    if (enabled && (botId || vaultScope))
      void refresh(epoch).catch(() => {
        if (epoch === generation.current) setError(t("Could not load credentials"));
      });
    return () => {
      generation.current++;
    };
  }, [botId, vaultScope, enabled, apiBase, spaceGeneration, sessionGeneration, refresh, t]);

  function save() {
    run({ kind: "save" });
  }
  async function storeCredential(send: SaveSend) {
    if (!form) return;
    let input: ReturnType<typeof credentialSubmission>;
    try {
      input = labelsOnly
        ? {
            botId: "vault",
            destination: {
              name: form.name,
              origin: form.origin,
              auth:
                form.type === "header"
                  ? { type: "header", name: form.headerName }
                  : form.type === "basic"
                    ? { type: "basic", username: form.username }
                    : { type: form.type },
            },
            value: "",
          }
        : credentialSubmission(
            botId ?? "vault",
            { ...form, name: !botId && !form.name.trim() ? "item" : form.name },
            structured,
          );
    } catch {
      setError(t("Check the name, site and credential fields"));
      return;
    }
    const epoch = generation.current;
    setError(null);
    setForm({
      ...form,
      username: form.type === "login" ? "" : form.username,
      value: "",
      fields: form.fields ? newLoginFields() : undefined,
      otp: "",
    });
    setStructured({});
    if (!requestContext.current) return;
    if (botId) await send("botSecrets/put", input);
    else
      await send("vault/put", {
        scope: vaultScope,
        destination: { ...input.destination, name: form.name.trim() || undefined },
        ...(labelsOnly ? {} : { value: input.value }),
        title: form.title,
        note: form.note,
      });
    if (epoch !== generation.current) return;
    setForm(null);
    await refresh(epoch);
  }

  function remove(item: BotSecretMetadata) {
    const epoch = generation.current;
    Alert.alert(t("Remove credential?"), t("Existing website sessions stay signed in."), [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: () => {
          if (epoch === generation.current) run({ kind: "remove", epoch, name: item.name });
        },
      },
    ]);
  }

  function openWebsiteSession() {
    if (!botId) return;
    const epoch = generation.current;
    Alert.alert(
      t("Sign out of the website"),
      t("Open the bot’s computer and sign out in its browser."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Open computer"),
          onPress: () => {
            if (epoch === generation.current)
              router.push({ pathname: "/computer", params: { botId } });
          },
        },
      ],
    );
  }

  function field(
    key: Exclude<keyof CredentialForm, "fields">,
    label: string,
    protectedValue = false,
  ) {
    if (!form) return null;
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ color: tokens.mutedForeground }}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          value={form[key] ?? ""}
          editable={!busy && !(replacing && key === "name")}
          onChangeText={(value) =>
            setForm((current) => (current ? { ...current, [key]: value } : null))
          }
          secureTextEntry={protectedValue}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType={protectedValue ? "password" : "none"}
          style={{
            color: tokens.foreground,
            borderColor: tokens.border,
            borderWidth: 1,
            borderRadius: 10,
            padding: 12,
          }}
        />
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={glassHeaderOptions(vaultScope ? t("Vault") : t("Credentials"))} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: tokens.background }}
        contentContainerStyle={{ padding: 20, gap: 16 }}
      >
        {header}
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error}
          </Text>
        ) : null}
        {enabled
          ? credentials.map((item) => (
              <View
                key={item.name}
                style={{
                  gap: 8,
                  paddingVertical: 12,
                  borderBottomColor: tokens.border,
                  borderBottomWidth: 1,
                }}
              >
                <Text style={{ color: tokens.foreground }}>{item.title || item.name}</Text>
                <Text style={{ color: tokens.mutedForeground }}>
                  {vaultItemSubtitle(item, {
                    apiKey: t("API key"),
                    expires: (date) => t("Expires {date}", { date }),
                  }) ||
                    (item.auth?.type === "card"
                      ? t("Card")
                      : item.auth?.type === "contact"
                        ? t("Contact")
                        : t("Command variable"))}
                </Text>
                {item.note ? (
                  <Text style={{ color: tokens.mutedForeground }}>{item.note}</Text>
                ) : null}
                <View style={{ flexDirection: "row", gap: 12, flexWrap: "wrap" }}>
                  {onReveal ? (
                    <NativeActionButton
                      label={t("Reveal")}
                      disabled={busy}
                      prominence="secondary"
                      fill={false}
                      onPress={() => onReveal(item.name)}
                    />
                  ) : null}
                  {!botId && item.auth ? (
                    <NativeActionButton
                      label={t("Edit details")}
                      disabled={busy}
                      prominence="secondary"
                      fill={false}
                      onPress={() => {
                        setLabelsOnly(true);
                        setReplacing(true);
                        setStructured({});
                        setForm({
                          ...emptyForm(enhancedLogin),
                          name: item.name,
                          origin: item.origin,
                          type: item.auth!.type,
                          headerName: item.auth!.type === "header" ? item.auth!.name : "",
                          username: item.auth!.type === "basic" ? item.auth!.username : "",
                          title: item.title ?? "",
                          note: item.note ?? "",
                        });
                      }}
                    />
                  ) : null}
                  {botId && item.auth?.type === "login" ? (
                    <NativeActionButton
                      label={t("Sign out of website")}
                      disabled={busy}
                      prominence="secondary"
                      fill={false}
                      onPress={openWebsiteSession}
                    />
                  ) : null}
                  {item.auth ? (
                    <NativeActionButton
                      label={t("Replace")}
                      disabled={busy}
                      prominence="secondary"
                      fill={false}
                      onPress={() => {
                        const auth = item.auth!;
                        setError(null);
                        setReplacing(true);
                        setLabelsOnly(false);
                        setStructured({});
                        setForm({
                          name: item.name,
                          origin: item.origin,
                          type: auth.type,
                          fields: enhancedLogin ? newLoginFields() : undefined,
                          otp: "",
                          username: auth.type === "basic" ? auth.username : "",
                          headerName: auth.type === "header" ? auth.name : "",
                          value: "",
                          title: item.title ?? "",
                          note: item.note ?? "",
                        });
                      }}
                    />
                  ) : null}
                  <NativeActionButton
                    label={t("Remove")}
                    disabled={busy}
                    prominence="secondary"
                    fill={false}
                    onPress={() => remove(item)}
                  />
                </View>
              </View>
            ))
          : null}
        {enabled && form ? (
          <View style={{ gap: 16 }}>
            {botId ? (
              field("name", t("Name"))
            ) : (
              <>
                {field("title", t("Title"))}
                {field("note", t("Note"))}
              </>
            )}
            {!labelsOnly ? (
              <>
                {!replacing ? (
                  <MenuPicker
                    label={t("Type")}
                    value={form.type}
                    choices={[
                      { key: "login", label: t("Website login") },
                      { key: "bearer", label: t("Bearer token") },
                      { key: "header", label: t("Header") },
                      { key: "basic", label: t("Basic auth") },
                      { key: "command", label: t("Command variable") },
                      ...(!botId
                        ? [
                            { key: "card", label: t("Card") },
                            { key: "contact", label: t("Contact") },
                          ]
                        : []),
                    ]}
                    onChange={(key) => {
                      if (!busy) {
                        setStructured({});
                        setForm({
                          ...form,
                          type: key as CredentialForm["type"],
                          value: "",
                          username: "",
                          fields: enhancedLogin ? newLoginFields() : undefined,
                          otp: "",
                        });
                      }
                    }}
                  />
                ) : null}
                {!isSitelessAuth(form.type) ? field("origin", t("Site")) : null}
                {form.type === "header" ? field("headerName", t("Header name")) : null}
                {form.type === "login" && form.fields ? (
                  <>
                    <LoginFieldsEditor
                      fields={form.fields ?? newLoginFields()}
                      editable={!busy}
                      inputs={loginInputs}
                      onEndEditing={() => {}}
                      onSubmit={() => void save()}
                      onChange={(update) =>
                        setForm((current) =>
                          current
                            ? { ...current, fields: update(current.fields ?? newLoginFields()) }
                            : null,
                        )
                      }
                    />
                    {field("otp", t("Authenticator key"), true)}
                  </>
                ) : form.type === "basic" || form.type === "login" ? (
                  field("username", t("Username"))
                ) : null}
                {form.type === "card" || form.type === "contact" ? (
                  <VaultStructuredFields
                    type={form.type}
                    value={structured}
                    onChange={setStructured}
                    contacts={credentials.filter((item) => item.auth?.type === "contact")}
                    disabled={busy}
                  />
                ) : form.type === "login" && form.fields ? null : (
                  field(
                    "value",
                    form.type === "login" || form.type === "basic" ? t("Password") : t("Value"),
                    true,
                  )
                )}
              </>
            ) : null}
            <NativeActionButton label={t("Save")} busy={busy} onPress={() => void save()} />
            <NativeActionButton
              label={t("Cancel")}
              disabled={busy}
              prominence="secondary"
              onPress={() => {
                setForm(null);
                setError(null);
              }}
            />
          </View>
        ) : enabled ? (
          <NativeActionButton
            label={t("Add credential")}
            disabled={busy}
            onPress={() => {
              setError(null);
              setReplacing(false);
              setLabelsOnly(false);
              setStructured({});
              setForm(emptyForm(enhancedLogin));
            }}
          />
        ) : null}
      </ScrollView>
    </>
  );
}
