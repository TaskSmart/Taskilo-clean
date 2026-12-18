import type { MemoryDocument, MemoryPromptBudget } from "@rakazo/contracts";
import { isDeletableMemoryDocument, omittedMemoryBytes } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useFocusEffect, useLocalSearchParams, useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, ScrollView, Text, TextInput, View } from "react-native";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import type { ApiRequestContext, MobileMe } from "../../lib/api/api";
import {
  captureApiRequestContext,
  currentApiBase,
  currentSpaceSelectionGeneration,
  rpc,
  subscribeApiBase,
  subscribeSpaceSelection,
} from "../../lib/api/api";
import { currentSessionGeneration, subscribeSessionGeneration } from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { useI18n } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import type { SaveSend } from "../../lib/query/query";
import { useSave } from "../../lib/query/query";

export default function MemoryScreen() {
  const { botId } = useLocalSearchParams<{
    botId?: string;
  }>();
  const endpoint = useSyncExternalStore(subscribeApiBase, currentApiBase);
  const space = useSyncExternalStore(subscribeSpaceSelection, currentSpaceSelectionGeneration);
  const session = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  return <MemoryEditor key={`${endpoint}:${space}:${session}:${botId ?? "user"}`} botId={botId} />;
}

function MemoryEditor({ botId }: { botId?: string }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const navigation = useNavigation();
  const alive = useRef(false);
  const context = useRef<Promise<ApiRequestContext> | null>(null);
  const generation = useRef(0);
  const saving = useRef(false);
  const saveRef = useRef<(revision?: number) => void>(() => {});
  const [notes, setNotes] = useState<MemoryDocument[] | null>(null);
  const [selected, setSelected] = useState<MemoryDocument | null>(null);
  const [draft, setDraft] = useState("");
  type NoteChange = { kind: "update"; revision: number } | { kind: "remove"; note: MemoryDocument };
  const { pending: busy, run } = useSave({
    save: async (action: NoteChange, send) => {
      if (action.kind === "update") return updateNote(action.revision, send);
      return deleteNote(action.note, send);
    },
  });
  const [loading, setLoading] = useState(true);
  const [editable, setEditable] = useState(false);
  const [budget, setBudget] = useState<MemoryPromptBudget | null>(null);
  const budgetAvailable = useRef(false);
  const kb = budget ? Math.ceil(omittedMemoryBytes(budget) / 1024) : 0;
  const [discarding, setDiscarding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = selected !== null && draft !== selected.content;
  useEffect(() => {
    alive.current = true;
    context.current = captureApiRequestContext();
    void bestEffort("memory  memory editor", context.current);
    return () => {
      alive.current = false;
      generation.current += 1;
    };
  }, []);
  async function requestContext() {
    if (!context.current) context.current = captureApiRequestContext();
    return context.current;
  }
  async function latest() {
    return rpc<MemoryDocument[]>(
      "memory/list",
      botId ? { botId, scope: "bot" } : { scope: "user" },
      { requestContext: await requestContext() },
    );
  }
  async function refreshBudget(mine: number) {
    if (!botId || !budgetAvailable.current) return;
    try {
      const next = await rpc<MemoryPromptBudget>(
        "memory/budget",
        { botId },
        { requestContext: await requestContext() },
      );
      if (alive.current && mine === generation.current) setBudget(next);
    } catch {
      /* A failed coverage estimate must not hide editable notes. */
    }
  }
  const refresh = useCallback(async () => {
    if (saving.current) return;
    const mine = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const request = await requestContext();
      const [docs, me] = await Promise.all([
        latest(),
        rpc<MobileMe>("me", {}, { requestContext: request }),
      ]);
      if (!alive.current || mine !== generation.current) return;
      setNotes(docs);
      setEditable(me.memoryEditingAvailable === true);
      budgetAvailable.current = me.memoryPromptBudgetAvailable === true;
      void refreshBudget(mine);
    } catch (cause) {
      if (alive.current && mine === generation.current)
        setError(errorText(cause, t("Could not load memory")));
    } finally {
      if (alive.current && mine === generation.current) setLoading(false);
    }
  }, [botId, t]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  usePreventRemove((dirty || busy) && !discarding, ({ data }) => {
    if (busy) return;
    Alert.alert(t("Discard changes?"), undefined, [
      { text: t("Keep editing"), style: "cancel" },
      {
        text: t("Discard"),
        style: "destructive",
        onPress: () => {
          setDiscarding(true);
          navigation.dispatch(data.action);
        },
      },
    ]);
  });
  function save(revision = selected?.revision) {
    if (revision !== undefined) run({ kind: "update", revision });
  }
  async function updateNote(expectedRevision: number, send: SaveSend) {
    if (!selected || !editable || saving.current || expectedRevision === undefined) return;
    saving.current = true;
    generation.current += 1;

    setLoading(false);
    setError(null);
    const note = selected;
    try {
      const saved = await send("memory/update", {
        documentId: note.id,
        content: draft,
        expectedRevision,
      });
      if (!alive.current) return;
      setNotes(
        (current) => current?.map((item) => (item.id === saved.id ? saved : item)) ?? [saved],
      );
      setSelected(saved);
      setDraft(saved.content);
      void refreshBudget(generation.current);
    } catch (cause) {
      if (!alive.current) return;
      if (
        (
          cause as {
            status?: unknown;
          } | null
        )?.status === 409
      ) {
        try {
          const found = (await latest()).find((item) => item.id === note.id);
          if (!alive.current) return;
          if (!found) {
            setError(t("This note no longer exists"));
            return;
          }
          Alert.alert(t("This note changed"), undefined, [
            { text: t("Keep editing"), style: "cancel" },
            {
              text: t("Use latest"),
              onPress: () => {
                if (alive.current) {
                  setSelected(found);
                  setDraft(found.content);
                }
              },
            },
            {
              text: t("Save mine"),
              style: "destructive",
              onPress: () => {
                if (alive.current) void saveRef.current(found.revision);
              },
            },
          ]);
        } catch (failure) {
          if (alive.current) setError(errorText(failure, t("Could not load memory")));
        }
      } else setError(errorText(cause, t("Could not save")));
    } finally {
      saving.current = false;
    }
  }
  saveRef.current = save;
  async function deleteNote(note: MemoryDocument, send: SaveSend) {
    if (!alive.current || saving.current) return;
    saving.current = true;
    generation.current += 1;

    setLoading(false);
    setError(null);

    try {
      await send("memory/remove", { documentId: note.id, expectedRevision: note.revision });
      if (!alive.current) return;
      setNotes((items) => items?.filter((item) => item.id !== note.id) ?? []);
      setSelected(null);
      setDraft("");
      setDiscarding(false);
    } catch (cause) {
      if (!alive.current) return;
      if (
        (
          cause as {
            status?: unknown;
          } | null
        )?.status === 404
      ) {
        setNotes((items) => items?.filter((item) => item.id !== note.id) ?? []);
        setSelected(null);
        setDraft("");
      } else setError(errorText(cause, t("Could not delete note")));
    } finally {
      saving.current = false;
    }
  }
  function removeNote() {
    if (!selected || !editable || saving.current || !isDeletableMemoryDocument(selected.path))
      return;
    const note = selected;
    Alert.alert(t("Delete note?"), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () => {
          if (alive.current) run({ kind: "remove", note });
        },
      },
    ]);
  }
  function closeNote() {
    const close = () => {
      setSelected(null);
      setDraft("");
      setError(null);
      setDiscarding(false);
    };
    if (!dirty) return close();
    Alert.alert(t("Discard changes?"), undefined, [
      { text: t("Keep editing"), style: "cancel" },
      { text: t("Discard"), style: "destructive", onPress: close },
    ]);
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      {kb > 0 ? (
        <Text style={{ color: tokens.mutedForeground }}>
          {t("About {kb} KB of memory no longer reaches the bot.", { kb })}
        </Text>
      ) : null}
      {selected ? (
        <>
          <Text selectable style={{ color: tokens.foreground, fontSize: 17 }}>
            {selected.path}
          </Text>
          <TextInput
            accessibilityLabel={t("Memory note")}
            multiline
            editable={editable && !busy}
            value={draft}
            onChangeText={setDraft}
            textAlignVertical="top"
            style={{
              minHeight: 280,
              color: tokens.foreground,
              backgroundColor: tokens.card,
              borderRadius: 12,
              padding: 16,
              fontSize: 16,
            }}
          />
          <View style={{ gap: 8 }}>
            {editable ? (
              <NativeActionButton
                label={busy ? t("Saving…") : t("Save")}
                disabled={busy || !dirty}
                onPress={() => void save()}
              />
            ) : null}
            {editable && isDeletableMemoryDocument(selected.path) ? (
              <NativeActionButton
                label={t("Delete")}
                prominence="secondary"
                disabled={busy}
                onPress={removeNote}
              />
            ) : null}
            <NativeActionButton
              label={t("Back")}
              prominence="secondary"
              disabled={busy}
              onPress={closeNote}
            />
          </View>
        </>
      ) : (
        <>
          {loading ? (
            <ActivityIndicator accessibilityLabel={t("Loading…")} color={tokens.mutedForeground} />
          ) : null}
          {notes?.length === 0 ? (
            <Text style={{ color: tokens.mutedForeground }}>{t("Nothing remembered yet")}</Text>
          ) : null}
          {notes?.length ? (
            <SettingsGroup>
              {notes.map((note) => (
                <SettingsRow
                  key={note.id}
                  accessibilityRole="button"
                  chevron="right"
                  title={note.path}
                  onPress={() => {
                    setSelected(note);
                    setDraft(note.content);
                    setDiscarding(false);
                  }}
                />
              ))}
            </SettingsGroup>
          ) : null}
          {!loading ? (
            <NativeActionButton
              label={t("Refresh")}
              prominence="secondary"
              onPress={() => void refresh()}
            />
          ) : null}
        </>
      )}
      {error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.destructive }}>
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}
