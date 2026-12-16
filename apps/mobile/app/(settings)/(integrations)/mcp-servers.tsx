import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { McpServer } from "@rakazo/contracts";
import { isRetryableError } from "@rakazo/core";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { NativeActionButton } from "../../../components/native/native-action-button";
import { NativeSwitch } from "../../../components/native/native-switch";
import { SettingsGroup, SettingsRow } from "../../../components/settings/settings-group";
import { MenuPicker } from "../../../components/ui/menu-picker";
import { captureApiRequestContext, rpc } from "../../../lib/api/api";
import { errorText } from "../../../lib/api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../../lib/api-request-owner";
import { useI18n } from "../../../lib/i18n/i18n";
import { mcpEditorConfig, mcpEditorDraft } from "../../../lib/mcp-editor";
import { native, useMobileTokens } from "../../../lib/native/native";
import { useSave } from "../../../lib/query/query";

export default function McpServersScreen() {
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  return <McpServersForm key={owner} owner={owner} />;
}

function McpServersForm({ owner }: { owner: string }) {
  const { serverId, headerNames, envNames } = useLocalSearchParams<{
    serverId?: string;
    headerNames?: string;
    envNames?: string;
  }>();
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const mounted = useRef(true);
  const sequence = useRef(0);
  const [rows, setRows] = useState<McpServer[]>([]);
  const [selected, setSelected] = useState<McpServer | null>(null);
  const [draft, setDraft] = useState(mcpEditorDraft());
  const [editing, setEditing] = useState(false);

  const [checking, setChecking] = useState<string | null>(null);
  const installing = rows.some((row) => row.health?.status === "installing");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const current = (read: number) =>
    mounted.current && sequence.current === read && mobileRequestOwner() === owner;
  const hintedNames = (value?: string) =>
    typeof value === "string"
      ? value
          .split(",")
          .filter((key) => /^[A-Za-z0-9_-]{1,128}$/.test(key))
          .slice(0, 32)
      : [];
  type Action =
    | { kind: "save"; config: ReturnType<typeof mcpEditorConfig> }
    | { kind: "test" | "remove"; server: McpServer };
  const { pending: busy, run } = useSave({
    save: async (action: Action, send) => {
      if (mobileRequestOwner() !== owner) return;
      const read = ++sequence.current;
      setError(null);
      if (action.kind === "remove") {
        await send("mcp/servers/remove", { id: action.server.id });
        if (!current(read)) return;
        setRows((before) => before.filter((row) => row.id !== action.server.id));
        setEditing(false);
        setSelected(null);
        setDraft(mcpEditorDraft());
        return;
      }
      let server: McpServer;
      if (action.kind === "save") {
        server = selected
          ? await send("mcp/servers/update", { id: selected.id, config: action.config })
          : await send("mcp/servers/create", action.config);
        if (!current(read)) return;
        setRows((before) => [...before.filter((row) => row.id !== server.id), server]);
        setSelected(server);
        setDraft(mcpEditorDraft(server));
        setEditing(false);
        if (server.health?.status !== "unknown" || server.health.checkedAt) return;
      } else server = action.server;
      setChecking(server.id);
      try {
        const next = await send("mcp/servers/test", { id: server.id });
        if (!current(read)) return;
        setRows((before) => before.map((row) => (row.id === next.id ? next : row)));
        setSelected(next);
      } catch (err) {
        if (current(read)) setError(errorText(err, t("Could not test connection")));
      } finally {
        if (current(read)) setChecking(null);
      }
    },
    onFailed: (err, action) => {
      if (mobileRequestOwner() === owner)
        setError(
          errorText(
            err,
            action.kind === "remove" ? t("Could not delete server") : t("Could not save server"),
          ),
        );
    },
  });
  function open(server?: McpServer) {
    setSelected(server ?? null);
    setDraft(
      mcpEditorDraft(
        server,
        server?.id === serverId ? hintedNames(headerNames) : [],
        server?.id === serverId ? hintedNames(envNames) : [],
      ),
    );
    setEditing(true);
    setError(null);
  }
  async function load() {
    const read = ++sequence.current;
    setLoading(true);
    setError(null);
    try {
      const requestContext = await captureApiRequestContext();
      if (!current(read)) return;
      const found = await rpc<McpServer[]>("mcp/servers/list", {}, { requestContext });
      if (!current(read)) return;
      setRows(found);
      const target = found.find((row) => row.id === serverId);
      if (target) open(target);
    } catch (err) {
      if (current(read)) setError(errorText(err, t("Could not load servers")));
    } finally {
      if (current(read)) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      sequence.current++;
    };
  }, []);
  const [nextCheck, scheduleCheck] = useState<(() => Promise<void>) | null>(null);
  useTimeout(
    () => {
      void nextCheck?.();
    },
    nextCheck && installing && !busy ? 2500 : null,
    nextCheck,
  );
  useFocusEffect(
    useCallback(() => {
      if (!installing || busy) return;
      const controller = new AbortController();
      const read = sequence.current;

      let inFlight = false;
      let stopped = false;
      const poll = async () => {
        if (stopped || controller.signal.aborted || inFlight || AppState.currentState !== "active")
          return;
        inFlight = true;
        try {
          const requestContext = await captureApiRequestContext();
          if (!current(read) || controller.signal.aborted) return;
          const found = await rpc<McpServer[]>(
            "mcp/servers/list",
            {},
            { requestContext, signal: controller.signal, skipSpaceAuthRecovery: true },
          );
          if (!current(read) || controller.signal.aborted) return;
          setRows(found);
          setSelected((before) => {
            const next = found.find((row) => row.id === before?.id);
            return before && next?.revision === before.revision
              ? { ...before, health: next.health }
              : before;
          });
        } catch (err) {
          if (!isRetryableError(err)) stopped = true;
        } finally {
          inFlight = false;
          if (!stopped && !controller.signal.aborted) scheduleCheck(() => () => poll());
        }
      };
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") {
          scheduleCheck(null);
          void poll();
        }
      });
      scheduleCheck(() => () => poll());
      return () => {
        controller.abort();
        scheduleCheck(null);
        subscription.remove();
      };
    }, [installing, busy, owner]),
  );
  function save() {
    if (busy || mobileRequestOwner() !== owner) return;
    let config: ReturnType<typeof mcpEditorConfig>;
    try {
      config = mcpEditorConfig(draft, selected ?? undefined);
    } catch {
      setError(t("Check the server fields and credential values."));
      return;
    }
    run({ kind: "save", config });
  }
  function testConnection(server: McpServer) {
    run({ kind: "test", server });
  }
  function remove(server: McpServer) {
    run({ kind: "remove", server });
  }

  const field = (
    label: string,
    value: string,
    change: (value: string) => void,
    secret = false,
    maxLength = 4096,
    multiline = false,
    placeholder?: string,
  ) => (
    <View style={{ gap: 6 }}>
      <Text style={{ color: tokens.mutedForeground }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={change}
        editable={!busy}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={maxLength}
        multiline={multiline}
        placeholder={placeholder}
        style={{
          color: tokens.foreground,
          backgroundColor: native.fill,
          padding: 14,
          borderRadius: 12,
        }}
      />
    </View>
  );
  const pairs = (kind: "headers" | "env" | "files", label: string) => (
    <View style={{ gap: 12 }}>
      <Text style={{ color: tokens.foreground }}>{label}</Text>
      {draft[kind].map(([name, value], index) => (
        <View key={index} style={{ gap: 8 }}>
          {field(
            t("Name"),
            name,
            (next) =>
              setDraft((before) => ({
                ...before,
                [kind]: before[kind].map((pair, i) => (i === index ? [next, pair[1]] : pair)),
              })),
            false,
            128,
          )}
          {field(
            t("Value"),
            value,
            (next) =>
              setDraft((before) => ({
                ...before,
                [kind]: before[kind].map((pair, i) => (i === index ? [pair[0], next] : pair)),
              })),
            kind !== "files",
            kind === "files" ? 65536 : 4096,
            kind === "files",
          )}
          <NativeActionButton
            label={t("Remove")}
            prominence="quiet"
            disabled={busy}
            onPress={() =>
              setDraft((before) => ({
                ...before,
                [kind]: before[kind].filter((_, i) => i !== index),
              }))
            }
          />
        </View>
      ))}
      <NativeActionButton
        label={t("Add value")}
        prominence="quiet"
        disabled={busy || draft[kind].length >= (kind === "files" ? 8 : 32)}
        onPress={() => setDraft((before) => ({ ...before, [kind]: [...before[kind], ["", ""]] }))}
      />
    </View>
  );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}
    >
      {error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.foreground }}>
          {error}
        </Text>
      ) : null}
      {loading ? (
        <ActivityIndicator color={tokens.foreground} />
      ) : !editing ? (
        <>
          <NativeActionButton label={t("Add server")} onPress={() => open()} />
          <SettingsGroup label={t("MCP servers")}>
            {rows.map((row) => (
              <SettingsRow
                key={row.id}
                title={row.name}
                detail={
                  (row.health?.status === "installing" || checking === row.id
                    ? t("Checking…")
                    : (row.health?.message ?? null)) ??
                  row.endpoint ??
                  row.command ??
                  row.transport
                }
                chevron="right"
                onPress={() => open(row)}
              />
            ))}
          </SettingsGroup>
          <Text style={{ color: tokens.mutedForeground }}>
            {t("OAuth authorization finishes in the web app.")}
          </Text>
        </>
      ) : (
        <>
          <NativeActionButton
            label={t("Back")}
            prominence="quiet"
            disabled={busy}
            onPress={() => {
              setEditing(false);
              setDraft(mcpEditorDraft());
            }}
          />
          {field(
            t("Name"),
            draft.name,
            (name) => setDraft((before) => ({ ...before, name })),
            false,
            120,
          )}
          {selected ? (
            <>
              <NativeActionButton
                label={
                  checking === selected.id || selected.health?.status === "installing"
                    ? t("Checking…")
                    : t("Test connection")
                }
                disabled={busy || !selected.enabled || selected.health?.status === "installing"}
                onPress={() => void testConnection(selected)}
              />
              {selected.health?.status === "unknown" &&
              selected.health.message &&
              checking !== selected.id ? (
                <Text style={{ color: tokens.mutedForeground }}>{selected.health.message}</Text>
              ) : null}
              {selected.health?.status === "error" && checking !== selected.id ? (
                <Text accessibilityRole="alert" style={{ color: tokens.foreground }}>
                  {selected.health.message}
                </Text>
              ) : null}
              {selected.health?.status === "ok" && checking !== selected.id ? (
                <Text style={{ color: tokens.mutedForeground }}>{t("Connection successful")}</Text>
              ) : null}
            </>
          ) : null}
          {draft.transport === "stdio" ? (
            <>
              {field(
                t("Command"),
                draft.command,
                (command) => setDraft((before) => ({ ...before, command })),
                false,
                512,
              )}
              {field(
                t("Arguments (JSON array)"),
                draft.args,
                (args) => setDraft((before) => ({ ...before, args })),
                false,
                131072,
                true,
                selected?.hasArgs ? t("Keep stored arguments") : "[]",
              )}
            </>
          ) : (
            <>
              {field(
                t("Server URL"),
                draft.endpoint,
                (endpoint) => setDraft((before) => ({ ...before, endpoint })),
                false,
                2048,
              )}
              <SettingsGroup>
                <MenuPicker
                  label={t("Transport")}
                  value={draft.transport}
                  disabled={busy}
                  choices={[
                    { key: "streamable_http", label: "HTTP" },
                    { key: "sse", label: "SSE" },
                  ]}
                  onChange={(transport) => {
                    if (transport === "streamable_http" || transport === "sse")
                      setDraft((before) => ({ ...before, transport }));
                  }}
                />
              </SettingsGroup>
            </>
          )}
          <SettingsGroup>
            <MenuPicker
              label={t("OAuth client")}
              value={draft.oauthClientUpdate}
              disabled={busy}
              choices={[
                {
                  key: "keep",
                  label: selected?.oauthClientId ? t("Keep stored client") : t("None"),
                },
                { key: "replace", label: t("Configure client") },
                ...(selected?.oauthClientId ? [{ key: "remove", label: t("Remove client") }] : []),
              ]}
              onChange={(oauthClientUpdate) => {
                if (
                  oauthClientUpdate === "keep" ||
                  oauthClientUpdate === "replace" ||
                  oauthClientUpdate === "remove"
                )
                  setDraft((before) => ({ ...before, oauthClientUpdate }));
              }}
            />
          </SettingsGroup>
          {draft.oauthClientUpdate === "replace" ? (
            <>
              {draft.transport === "stdio"
                ? field(
                    t("Authorization server"),
                    draft.authorizationServer,
                    (authorizationServer) =>
                      setDraft((before) => ({ ...before, authorizationServer })),
                    false,
                    2048,
                  )
                : null}
              {field(
                t("Client ID"),
                draft.clientId,
                (clientId) => setDraft((before) => ({ ...before, clientId })),
                false,
                512,
              )}
              {field(
                t("Client secret"),
                draft.clientSecret,
                (clientSecret) => setDraft((before) => ({ ...before, clientSecret })),
                true,
                4096,
              )}
              {field(
                t("Scopes"),
                draft.scope,
                (scope) => setDraft((before) => ({ ...before, scope })),
                false,
                2000,
              )}
              {field(
                t("Authorization parameters"),
                draft.authorizationParams,
                (authorizationParams) => setDraft((before) => ({ ...before, authorizationParams })),
                false,
                1000,
              )}
            </>
          ) : null}
          <SettingsGroup>
            <SettingsRow
              title={t("Enabled")}
              trailing={
                <NativeSwitch
                  accessibilityLabel={t("Enabled")}
                  value={draft.enabled}
                  disabled={busy}
                  onValueChange={(enabled) => setDraft((before) => ({ ...before, enabled }))}
                />
              }
            />
            <MenuPicker
              label={t("Credentials")}
              value={draft.credentialUpdate}
              disabled={busy}
              choices={(selected
                ? (["keep", "replace", "clear"] as const)
                : (["replace"] as const)
              ).map((mode) => ({
                key: mode,
                label:
                  mode === "keep"
                    ? t("Keep stored credentials")
                    : mode === "replace"
                      ? t("Replace credentials")
                      : t("Clear credentials"),
              }))}
              onChange={(credentialUpdate) => {
                if (
                  credentialUpdate === "keep" ||
                  credentialUpdate === "replace" ||
                  credentialUpdate === "clear"
                )
                  setDraft((before) => ({ ...before, credentialUpdate }));
              }}
            />
          </SettingsGroup>
          <Text style={{ color: tokens.mutedForeground }}>
            {t("Changing the server destination removes its old credentials.")}
          </Text>
          {draft.credentialUpdate === "replace" ? (
            <>
              <Text style={{ color: tokens.mutedForeground }}>
                {t("Enter all values to keep. Stored values are never shown.")}
              </Text>
              {field(
                t("Secret"),
                draft.secret,
                (secret) => setDraft((before) => ({ ...before, secret })),
                true,
                16384,
              )}
              {draft.transport === "stdio" ? (
                <>
                  {pairs("env", t("Environment variables"))}
                  {pairs("files", t("Credential files"))}
                </>
              ) : (
                pairs("headers", t("Headers"))
              )}
            </>
          ) : null}
          <NativeActionButton label={t("Save")} busy={busy} onPress={() => void save()} />
          {selected ? (
            <NativeActionButton
              label={t("Delete server")}
              prominence="quiet"
              disabled={busy}
              onPress={() =>
                Alert.alert(
                  t("Delete server?"),
                  t("This removes the server from every bot in this Space."),
                  [
                    { text: t("Cancel"), style: "cancel" },
                    {
                      text: t("Delete"),
                      style: "destructive",
                      onPress: () => void remove(selected),
                    },
                  ],
                )
              }
            />
          ) : null}
        </>
      )}
      {error && !editing ? (
        <NativeActionButton label={t("Retry")} onPress={() => void load()} />
      ) : null}
    </ScrollView>
  );
}
