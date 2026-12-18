import type {
  AgentImportFile,
  AgentImportMemoryDestination,
  AgentImportPlan,
  ComputerMode,
} from "@rakazo/contracts";
import {
  AgentImportCreateInput,
  AgentImportFilesSchema,
  BOT_DESCRIPTION_MAX_LENGTH,
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  GROK_BOT_EXPORT_PATH,
} from "@rakazo/contracts";
import type { AgentImportReader, GrokBot } from "@rakazo/core";
import {
  AGENT_IMPORT_ARCHIVE_LIMITS,
  AGENT_IMPORT_PROMPT,
  agentImportSkillFiles,
  agentImportUpload,
  chooseAgentImportFiles,
  combineImportedInstructions,
  GROK_BOT_EXPORT_PROMPT,
  GROK_BOT_REPLY_MAX_LENGTH,
  grokBotExportJson,
  hasAgentImportSecrets,
  newClientId,
  openAgentImportArchive,
  parseGrokBotExport,
} from "@rakazo/core";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { Stack, useRouter } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { ComputerModePicker } from "../components/computers/computer-mode-picker";
import { glassHeaderOptions } from "../components/native/glass-title";
import { NativeActionButton } from "../components/native/native-action-button";
import { NativeSwitch } from "../components/native/native-switch";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { errorText } from "../lib/api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../lib/api-request-owner";
import { useI18n } from "../lib/i18n/i18n";
import { native, useMobileTokens } from "../lib/native/native";
import type { SaveSend } from "../lib/query/query";
import { useSave } from "../lib/query/query";

/** A new owner remounts the entire file/secret selection before another request can start. */
export default function ImportBotScreen() {
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  return <ImportBotForm key={owner} owner={owner} />;
}

function ImportBotForm({ owner }: { owner: string }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<AgentImportPlan | null>(null);
  const [files, setFiles] = useState<AgentImportFile[]>([]);
  const [reader, setReader] = useState<AgentImportReader | null>(null);
  const [hasSecrets, setHasSecrets] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [siblings, setSiblings] = useState<Record<string, string[]>>({});
  const [grokBots, setGrokBots] = useState<GrokBot[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [destinations, setDestinations] = useState<Record<string, AgentImportMemoryDestination>>(
    {},
  );
  const [expanded, setExpanded] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [computerMode, setComputerMode] = useState<ComputerMode>("team");
  type ImportAction = "file" | "text" | "create" | { botIndex: number } | { secrets: boolean };
  const { pending: busy, run } = useSave({
    save: async (action: ImportAction, send) => {
      if (action === "create") return create(send);
      if (action === "file") return pickFile(send);
      if (action === "text") return readText(send, text);
      if ("botIndex" in action) {
        const bot = grokBots[action.botIndex];
        if (bot)
          await preview(send, [{ path: GROK_BOT_EXPORT_PATH, content: grokBotExportJson(bot) }]);
      } else if (reader) await loadSource(send, reader, action.secrets, ++sequence.current);
    },
    onFailed: (err) => setError(errorText(err)),
  });
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const importKey = useRef(newClientId());
  const current = (read: number) => sequence.current === read && owner === mobileRequestOwner();
  useEffect(
    () => () => {
      sequence.current++;
    },
    [],
  );

  async function preview(
    send: SaveSend,
    next: AgentImportFile[],
    secretChoice = false,
    skillFiles: Record<string, string[]> = {},
    read = ++sequence.current,
  ) {
    if (!current(read)) return;
    setError(null);
    try {
      const parsed = AgentImportFilesSchema.parse(next);

      if (!current(read)) return;
      const result = await send("bots/importPreview", {
        files: parsed,
        includeSecrets: secretChoice,
        skillFiles,
      });
      if (!current(read)) return;
      setFiles(parsed);
      setPlan(result);
      setSiblings(skillFiles);
      setIncludeSecrets(secretChoice);
      setName(result.suggestedName);
      setDescription(result.suggestedDescription);
      // Executable items, keys, defaults and key-looking prose need an explicit selection.
      setSelected(
        new Set(
          [...result.instructions, ...result.memory]
            .filter((item) => !item.stock && !item.containsKey)
            .map((item) => item.id),
        ),
      );
      setDestinations({});
    } catch (err) {
      if (current(read)) setError(errorText(err, t("Could not read these files")));
    }
  }
  async function loadSource(
    send: SaveSend,
    source: AgentImportReader,
    secrets: boolean,
    read: number,
  ) {
    const chosen = await chooseAgentImportFiles(source.paths, source.read, {
      includeSecrets: secrets,
      size: source.size,
    });
    if (!current(read)) return;
    setReader(source);
    setHasSecrets(
      chosen.hasSecretFiles ||
        chosen.entries.some((item) => hasAgentImportSecrets(item.home, item.content)),
    );
    setGrokBots([]);
    const skillFiles = agentImportSkillFiles(
      source.paths,
      new Map(chosen.entries.map((item) => [item.path, item.home])),
    );
    await preview(
      send,
      agentImportUpload(chosen.entries, { includeSecrets: secrets }),
      secrets,
      skillFiles,
      read,
    );
  }
  async function pickFile(send: SaveSend) {
    let cachedFile: File | null = null;
    const read = ++sequence.current;
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
      if (!current(read) || picked.canceled) return;
      const asset = picked.assets[0];
      if (!asset) return;
      // Native keeps the shared inflated/file limits with a smaller in-memory archive budget.
      const limit = 32 * 1024 * 1024;
      const file = new File(asset.uri);
      if (asset.uri.startsWith(Paths.cache.uri)) cachedFile = file;
      if ((asset.size ?? file.size) > limit)
        throw new Error(t("These files are too large to import."));
      importKey.current = newClientId();
      setReader(null);
      setHasSecrets(false);
      setIncludeSecrets(false);
      if (/\.(?:zip|tar|tgz|tar\.gz)$/i.test(asset.name)) {
        const archive = openAgentImportArchive(await file.bytes(), {
          ...AGENT_IMPORT_ARCHIVE_LIMITS,
          archiveBytes: limit,
        });
        await loadSource(send, archive, false, read);
      } else {
        if ((asset.size ?? file.size) > GROK_BOT_REPLY_MAX_LENGTH * 4)
          throw new Error(t("These files are too large to import."));
        await readText(send, await file.text(), read);
      }
    } catch (err) {
      if (current(read)) setError(errorText(err, t("This backup could not be read.")));
    } finally {
      // DocumentPicker owns this cache copy; the provider's original is never deleted.
      try {
        cachedFile?.delete();
      } catch {
        /* The OS may already have cleared its cache. */
      }
    }
  }
  async function readText(send: SaveSend, value: string, read = ++sequence.current) {
    if (!current(read)) return;
    if (value.length > GROK_BOT_REPLY_MAX_LENGTH) {
      setError(t("These files are too large to import."));
      return;
    }
    importKey.current = newClientId();
    setReader(null);
    setHasSecrets(false);
    setIncludeSecrets(false);
    if (/grok-bot-export/.test(value)) {
      try {
        const bots = parseGrokBotExport(value);
        setGrokBots(bots);
        if (bots.length === 1)
          await preview(
            send,
            [{ path: GROK_BOT_EXPORT_PATH, content: grokBotExportJson(bots[0]!) }],
            false,
            {},
            read,
          );
      } catch {
        if (current(read))
          setError(t("That isn't a Grok Bot export. Paste the Bot's whole reply."));
      }
    } else {
      setGrokBots([]);
      await preview(send, [{ path: "agent.md", content: value }], false, {}, read);
    }
  }
  async function copyPrompt(prompt: string) {
    try {
      await Clipboard.setStringAsync(prompt);
    } catch {
      setError(t("Could not copy. Try again."));
    }
  }
  const picked = <T extends { id: string }>(items: T[]) =>
    items.filter((item) => selected.has(item.id));
  const instructions = plan ? combineImportedInstructions(picked(plan.instructions)) : "";
  async function create(send: SaveSend) {
    if (!plan || busy || !name.trim() || instructions.length > BOT_INSTRUCTIONS_MAX_LENGTH) return;
    const read = ++sequence.current;
    setError(null);
    try {
      const input = AgentImportCreateInput.parse({
        importKey: importKey.current,
        files,
        includeSecrets,
        skillFiles: siblings,
        name,
        description,
        computerMode,
        selection: {
          instructions: picked(plan.instructions).map((item) => item.id),
          memory: picked(plan.memory).map((item) => ({
            id: item.id,
            destination: destinations[item.id] ?? "bot",
          })),
          skills: picked(plan.skills).map((item) => item.id),
          model: Boolean(plan.model && selected.has(plan.model.id)),
          mcpServers: picked(plan.mcpServers).map((item) => item.id),
          routines: picked(plan.routines).map((item) => item.id),
          apiKeys: picked(plan.apiKeys).map((item) => item.id),
        },
      });

      if (!current(read)) return;
      const bot = await send("bots/importCreate", input, { timeoutMs: null });
      if (current(read))
        router.replace({ pathname: "/thread", params: { botId: bot.id, name: bot.name } });
    } catch (err) {
      if (current(read)) setError(errorText(err, t("Could not create bot")));
    }
  }
  const field = {
    color: tokens.foreground,
    backgroundColor: native.fill,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
  };
  const row = (
    item: {
      id: string;
      title: string;
      content?: string;
      status?: { kind: string };
      stock?: boolean;
      containsKey?: boolean;
    },
    memory = false,
  ) => {
    const disabled = busy || item.status?.kind === "unsupported";
    const detail = item.containsKey
      ? t("May contain an API key")
      : item.stock
        ? t("Default")
        : item.status?.kind === "needs_setup"
          ? t("Needs setup")
          : undefined;
    return (
      <View key={item.id}>
        <SettingsRow
          title={item.title}
          detail={detail}
          onPress={
            item.content ? () => setExpanded(expanded === item.id ? null : item.id) : undefined
          }
          trailing={
            <NativeSwitch
              accessibilityLabel={item.title}
              value={selected.has(item.id)}
              disabled={disabled}
              onValueChange={(value) =>
                setSelected((before) => {
                  const next = new Set(before);
                  if (value) next.add(item.id);
                  else next.delete(item.id);
                  return next;
                })
              }
            />
          }
        />
        {expanded === item.id && item.content ? (
          <Text selectable style={{ color: tokens.foreground, padding: 16 }}>
            {item.content}
          </Text>
        ) : null}
        {memory && selected.has(item.id) ? (
          <SettingsRow
            title={t("Share with all bots")}
            trailing={
              <NativeSwitch
                accessibilityLabel={t("Share with all bots")}
                disabled={busy}
                value={destinations[item.id] === "space"}
                onValueChange={(value) =>
                  setDestinations((before) => ({ ...before, [item.id]: value ? "space" : "bot" }))
                }
              />
            }
          />
        ) : null}
      </View>
    );
  };
  return (
    <>
      <Stack.Screen options={glassHeaderOptions(t("Import a bot"))} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 20, paddingBottom: 48, gap: 16 }}
      >
        {error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
            {error}
          </Text>
        ) : null}
        {!plan ? (
          <>
            <NativeActionButton
              label={t("Choose a file")}
              disabled={busy}
              onPress={() => run("file")}
            />
            <View style={{ flexDirection: "row", gap: 16, flexWrap: "wrap" }}>
              <NativeActionButton
                label={t("Copy prompt")}
                prominence="quiet"
                onPress={() => void copyPrompt(AGENT_IMPORT_PROMPT)}
              />
              <NativeActionButton
                label={t("Copy Grok Bot prompt")}
                prominence="quiet"
                onPress={() => void copyPrompt(GROK_BOT_EXPORT_PROMPT)}
              />
            </View>
            <TextInput
              accessibilityLabel={t("Paste the reply")}
              placeholder={t("Paste the reply")}
              placeholderTextColor={tokens.mutedForeground}
              value={text}
              onChangeText={setText}
              maxLength={GROK_BOT_REPLY_MAX_LENGTH}
              multiline
              style={[field, { minHeight: 180, textAlignVertical: "top" }]}
              editable={!busy}
            />
            <NativeActionButton
              label={t("Continue")}
              busy={busy}
              disabled={!text.trim()}
              onPress={() => run("text")}
            />
            {grokBots.length > 1 ? (
              <SettingsGroup label={t("Choose a bot")}>
                {grokBots.map((bot, index) => (
                  <SettingsRow
                    key={index}
                    title={bot.name}
                    chevron="right"
                    onPress={() => run({ botIndex: index })}
                  />
                ))}
              </SettingsGroup>
            ) : null}
          </>
        ) : (
          <>
            <NativeActionButton
              label={t("Back")}
              prominence="quiet"
              disabled={busy}
              onPress={() => {
                sequence.current++;
                setPlan(null);
                setFiles([]);
                setSelected(new Set());
              }}
            />
            {reader && hasSecrets ? (
              <SettingsGroup>
                <SettingsRow
                  title={t("Include API keys and credentials")}
                  trailing={
                    <NativeSwitch
                      accessibilityLabel={t("Include API keys and credentials")}
                      value={includeSecrets}
                      disabled={busy}
                      onValueChange={(value) => run({ secrets: value })}
                    />
                  }
                />
              </SettingsGroup>
            ) : null}
            <TextInput
              accessibilityLabel={t("Name")}
              value={name}
              onChangeText={setName}
              maxLength={BOT_NAME_MAX_LENGTH}
              editable={!busy}
              style={field}
            />
            <TextInput
              accessibilityLabel={t("Description")}
              value={description}
              onChangeText={setDescription}
              maxLength={BOT_DESCRIPTION_MAX_LENGTH}
              multiline
              editable={!busy}
              style={field}
            />
            {plan.instructions.length ? (
              <SettingsGroup label={t("Instructions")}>
                {plan.instructions.map((item) => row(item))}
              </SettingsGroup>
            ) : null}
            {plan.memory.length ? (
              <SettingsGroup label={t("Memory")}>
                {plan.memory.map((item) => row(item, true))}
              </SettingsGroup>
            ) : null}
            {plan.skills.length ? (
              <SettingsGroup label={t("Skills")}>
                {plan.skills.map((item) => row(item))}
              </SettingsGroup>
            ) : null}
            {plan.model ? (
              <SettingsGroup label={t("Model")}>
                {row({
                  ...plan.model,
                  status: {
                    kind:
                      plan.model.status === "unknown"
                        ? "unsupported"
                        : plan.model.status === "needs_key"
                          ? "needs_setup"
                          : "ready",
                  },
                })}
              </SettingsGroup>
            ) : null}
            {plan.mcpServers.length ? (
              <SettingsGroup label={t("MCP servers")}>
                {plan.mcpServers.map((item) => row(item))}
              </SettingsGroup>
            ) : null}
            {plan.routines.length ? (
              <SettingsGroup label={t("Routines")}>
                {plan.routines.map((item) => row(item))}
              </SettingsGroup>
            ) : null}
            {plan.apiKeys.length ? (
              <SettingsGroup label={t("API keys")}>
                {plan.apiKeys.map((item) => row(item))}
              </SettingsGroup>
            ) : null}
            {plan.skipped.length ? (
              <SettingsGroup label={t("Skipped")}>
                {plan.skipped.map((item, index) => (
                  <SettingsRow key={index} title={item.path} />
                ))}
              </SettingsGroup>
            ) : null}
            <ComputerModePicker value={computerMode} onChange={setComputerMode} disabled={busy} />
            <NativeActionButton
              label={t("Create")}
              busy={busy}
              disabled={!name.trim() || instructions.length > BOT_INSTRUCTIONS_MAX_LENGTH}
              onPress={() => run("create")}
            />
          </>
        )}
      </ScrollView>
    </>
  );
}
