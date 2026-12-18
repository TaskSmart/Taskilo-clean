import type { LocalAgentClient, LocalAgentSelection } from "@rakazo/chat-ui/local-agent";
import {
  approvalOpen,
  installationGuides,
  runActive,
  runtimeNames,
  useLocalAgent,
} from "@rakazo/chat-ui/local-agent";
import { useState } from "react";
import { Alert, Linking, StyleSheet, Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { localAgentClient } from "../lib/local-agent-client";
import { useMobileTokens } from "../lib/native/native";
import { NativeActionButton } from "./native/native-action-button";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";
import { MenuPicker } from "./ui/menu-picker";

export function LocalAgentPanel({
  client = localAgentClient,
  botId,
  conversationId,
}: {
  client?: LocalAgentClient;
  botId?: string;
  conversationId?: string;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <SettingsGroup>
        <SettingsRow
          title={t("Local coding agent")}
          value={open ? t("Hide") : undefined}
          chevron="down"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
        />
      </SettingsGroup>
      {open ? (
        <LocalAgentControls
          key={`${botId}:${conversationId}`}
          client={client}
          botId={botId}
          conversationId={conversationId}
        />
      ) : null}
    </View>
  );
}

function LocalAgentControls({
  client,
  botId,
  conversationId,
}: {
  client: LocalAgentClient;
  botId?: string;
  conversationId?: string;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const agent = useLocalAgent(
    client,
    botId && conversationId ? { botId, conversationId } : undefined,
  );
  const [prompt, setPrompt] = useState("");
  const choose = (next: LocalAgentSelection) => {
    if (agent.runs.length)
      Alert.alert(
        t("Start a fresh session?"),
        t(
          "Changing computer, agent, or folder starts a new agent session. Taskilo history stays available.",
        ),
        [
          { text: t("Keep current session"), style: "cancel" },
          { text: t("Start a fresh session"), onPress: () => agent.choose(next) },
        ],
      );
    else agent.choose(next);
  };
  const muted = { color: tokens.mutedForeground };
  const text = { color: tokens.foreground };
  const runtimeStatus =
    !agent.runtime || agent.runtime.availability === "missing"
      ? t("Not installed")
      : agent.runtime.availability === "incompatible" || !agent.runtime.capabilities.cancellation
        ? t("Update required")
        : agent.runtime.availability !== "ready"
          ? t("Check required")
          : agent.runtime.authentication !== "authenticated"
            ? t("Sign in required")
            : agent.runtime.capabilities.fileChanges
              ? t("Ready")
              : t("Ready (restricted)");
  const runStatus = {
    queued: t("Queued"),
    awaiting_host: t("Waiting for computer"),
    starting: t("Starting"),
    running: t("Running"),
    awaiting_approval: t("Approval required"),
    completed: t("Completed"),
    failed: t("Failed"),
    cancelled: t("Cancelled"),
    interrupted: t("Interrupted"),
  };
  return (
    <View testID="local-agent-controls" style={styles.content}>
      <NativeActionButton
        label={t("Check again")}
        prominence="secondary"
        disabled={agent.pending || agent.loading}
        onPress={() => void agent.refresh()}
      />
      {agent.loading ? (
        <Text accessibilityLiveRegion="polite" style={muted}>
          {t("Checking computers…")}
        </Text>
      ) : null}
      {agent.error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {agent.failure === "submission"
            ? t(
                "Request status is unknown. Check conversation history before sending again; changes may already have been made.",
              )
            : agent.failure === "action"
              ? t("Could not complete this request. Check Taskilo desktop and try again.")
              : t("Could not refresh local agents. Check your connection and try again.")}
        </Text>
      ) : null}
      {!agent.loading && !agent.error && !agent.hosts.length ? (
        <Text style={muted}>
          {t(
            "Open Taskilo desktop and sign in to pair a computer. Install and sign in to Codex CLI or Claude Code there.",
          )}
        </Text>
      ) : null}
      {agent.hosts.length ? (
        <SettingsGroup>
          {!agent.pending && !agent.active ? (
            <MenuPicker
              label={t("Connected computer")}
              choices={[
                { key: "", label: t("Choose a computer") },
                ...agent.hosts
                  .filter((host) => host.state !== "revoked")
                  .map((host) => ({
                    key: host.hostId,
                    label: `${host.name} (${host.state === "online" ? t("Online") : t("Offline")})`,
                  })),
              ]}
              value={agent.selection.hostId}
              onChange={(hostId) => choose({ ...agent.selection, hostId, folderGrantId: "" })}
            />
          ) : (
            <SettingsRow title={t("Connected computer")} value={agent.host?.name} />
          )}
        </SettingsGroup>
      ) : null}
      {agent.host ? (
        <>
          <Text accessibilityLiveRegion="polite" style={muted}>
            {agent.host.name} ({agent.host.os}){"\n"}
            {agent.host.state === "online"
              ? t("Online")
              : agent.host.state === "revoked"
                ? t("Revoked")
                : t("Offline")}
            {"\n"}
            {t("Last seen")} {new Date(agent.host.lastSeenAt).toLocaleString()}
          </Text>
          {agent.host.state !== "online" ? (
            <Text accessibilityRole="alert" style={text}>
              {t("Open Taskilo desktop on {host} and reconnect it to run local tasks.", {
                host: agent.host.name,
              })}
            </Text>
          ) : null}
          <SettingsGroup>
            {!agent.pending && !agent.active ? (
              <MenuPicker
                label={t("Local coding agent")}
                choices={[
                  { key: "codex", label: "Codex CLI" },
                  { key: "claude", label: "Claude Code" },
                ]}
                value={agent.selection.runtimeId}
                onChange={(runtimeId) =>
                  choose({
                    ...agent.selection,
                    runtimeId: runtimeId === "claude" ? "claude" : "codex",
                  })
                }
              />
            ) : (
              <SettingsRow
                title={t("Local coding agent")}
                value={runtimeNames[agent.selection.runtimeId]}
              />
            )}
          </SettingsGroup>
          <Text accessibilityLiveRegion="polite" style={text}>
            {runtimeNames[agent.selection.runtimeId]} {agent.runtime?.version}
            {"\n"}
            <Text style={muted}>{runtimeStatus}</Text>
          </Text>
          {agent.runtime?.checkedAt ? (
            <Text style={muted}>
              {t("Last checked")} {new Date(agent.runtime.checkedAt).toLocaleString()}
            </Text>
          ) : null}
          {runtimeStatus !== t("Ready") ? (
            <>
              <Text style={muted}>
                {t("Install, update, or sign in on {host} using Taskilo desktop.", {
                  host: agent.host.name,
                })}
              </Text>
              <NativeActionButton
                label={t("Open installation guide")}
                prominence="plain"
                onPress={() =>
                  void Linking.openURL(installationGuides[agent.selection.runtimeId]).catch(() =>
                    Alert.alert(t("Could not open installation guide")),
                  )
                }
              />
            </>
          ) : null}
          <SettingsGroup>
            {!agent.pending && !agent.active && agent.fresh ? (
              <MenuPicker
                label={t("Working folder")}
                choices={[
                  { key: "", label: t("Choose an approved folder") },
                  ...agent.folders.map((folder) => ({
                    key: folder.id,
                    label: `${folder.displayName} (${folder.displayPath})`,
                  })),
                ]}
                value={agent.selection.folderGrantId}
                onChange={(folderGrantId) => choose({ ...agent.selection, folderGrantId })}
              />
            ) : (
              <SettingsRow title={t("Working folder")} value={agent.folder?.displayName} />
            )}
          </SettingsGroup>
          {!agent.folders.length ? (
            <Text style={muted}>
              {t("Approve a working folder in Taskilo desktop on {host}.", {
                host: agent.host.name,
              })}
            </Text>
          ) : null}
          {agent.runtime?.availability === "ready" &&
          agent.runtime.authentication === "authenticated" &&
          !agent.runtime.capabilities.fileChanges ? (
            <Text style={muted}>
              {t(
                "Restricted mode can inspect and plan in this folder. File changes stay disabled until native approval handling is available.",
              )}
            </Text>
          ) : null}
          {agent.folder ? (
            <>
              <Text style={text}>
                {agent.runtime?.capabilities.fileChanges
                  ? t("Read and write")
                  : t("Restricted read-only")}
                {"\n"}
                <Text style={muted}>
                  {agent.folder.displayName}
                  {"\n"}
                  {agent.folder.displayPath}
                </Text>
              </Text>
              <NativeActionButton
                label={t("Revoke folder access")}
                prominence="destructive"
                disabled={agent.pending || agent.active}
                onPress={() => {
                  const folder = agent.folder;
                  if (!folder) return;
                  Alert.alert(t("Revoke folder access?"), folder.displayName, [
                    { text: t("Keep access"), style: "cancel" },
                    {
                      text: t("Revoke access"),
                      style: "destructive",
                      onPress: () => void agent.revokeFolder(folder),
                    },
                  ]);
                }}
              />
            </>
          ) : null}
        </>
      ) : null}
      {botId && conversationId ? (
        <>
          <TextInput
            accessibilityLabel={t("Task for local coding agent")}
            multiline
            value={prompt}
            onChangeText={setPrompt}
            editable={!agent.pending}
            style={[
              styles.prompt,
              {
                color: tokens.foreground,
                borderColor: tokens.border,
                backgroundColor: tokens.card,
              },
            ]}
          />
          <Text style={muted}>{t("Actions follow Taskilo approval policy.")}</Text>
          <NativeActionButton
            label={t("Run on selected computer")}
            disabled={!agent.ready || agent.pending || !prompt.trim()}
            onPress={() =>
              void agent.start(prompt).then((ok) => {
                if (ok) setPrompt("");
              })
            }
          />
        </>
      ) : null}
      {agent.runs.map((run) => (
        <View key={run.id} style={[styles.run, { borderColor: tokens.border }]}>
          <Text accessibilityLiveRegion="polite" style={text}>
            {runtimeNames[run.runtimeId]}
            {"\n"}
            {agent.hosts.find((host) => host.hostId === run.hostId)?.name ??
              t("Computer unavailable")}
            {"\n"}
            {run.cancellationRequested && runActive(run)
              ? t("Stop requested. Waiting for computer")
              : runStatus[run.state]}
          </Text>
          <Text style={muted}>
            {agent.folders.find((folder) => folder.id === run.folderGrantId)?.displayName ??
              t("Previously approved folder")}
            {"\n"}
            {agent.folders.find((folder) => folder.id === run.folderGrantId)?.displayPath}
          </Text>
          {run.output ? (
            <Text selectable style={text}>
              {run.output}
            </Text>
          ) : null}
          {run.state === "interrupted" || run.state === "failed" ? (
            <Text style={muted}>
              {t(
                "Partial output is preserved. Review it before sending a new task; changes may already have been made.",
              )}
            </Text>
          ) : null}
          {run.state === "awaiting_approval" && !run.approvals.length ? (
            <Text accessibilityLiveRegion="polite" style={muted}>
              {t("Open Taskilo desktop to review this approval.")}
            </Text>
          ) : null}
          {run.errorCode === "session_missing" && client.freshSession ? (
            <>
              <Text style={muted}>
                {t(
                  "The agent session is missing. Start a fresh session to continue; Taskilo history stays available.",
                )}
              </Text>
              <NativeActionButton
                label={t("Start a fresh local-agent session")}
                disabled={agent.pending || agent.active}
                onPress={() => void agent.freshSession()}
              />
            </>
          ) : null}
          {run.approvals.map((approval) => (
            <View key={approval.id} style={styles.content}>
              <Text style={text}>{approval.summary}</Text>
              {approvalOpen(run, approval) ? (
                <>
                  <NativeActionButton
                    label={t("Allow once")}
                    disabled={
                      agent.pending ||
                      !agent.fresh ||
                      agent.hosts.find((host) => host.hostId === run.hostId)?.state !== "online"
                    }
                    onPress={() => void agent.approve(run, approval, "allow")}
                  />
                  <NativeActionButton
                    label={t("Deny")}
                    prominence="secondary"
                    disabled={
                      agent.pending ||
                      !agent.fresh ||
                      agent.hosts.find((host) => host.hostId === run.hostId)?.state !== "online"
                    }
                    onPress={() => void agent.approve(run, approval, "deny")}
                  />
                </>
              ) : (
                <Text accessibilityLiveRegion="polite" style={muted}>
                  {approval.decision === "allow"
                    ? t("Allowed once")
                    : approval.decision === "deny"
                      ? t("Denied")
                      : t("Approval expired or closed. No action was approved.")}
                </Text>
              )}
            </View>
          ))}
          {runActive(run) ? (
            <NativeActionButton
              label={t("Stop local agent")}
              prominence="destructive"
              disabled={agent.pending || run.cancellationRequested}
              onPress={() => void agent.cancel(run)}
            />
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 12 },
  prompt: {
    minHeight: 88,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    textAlignVertical: "top",
  },
  run: { gap: 12, borderWidth: 1, borderRadius: 12, padding: 12 },
});
