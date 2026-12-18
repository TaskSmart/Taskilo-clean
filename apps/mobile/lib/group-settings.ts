import { GROUP_MEMBER_MAX, GROUP_MEMBER_MIN, GROUP_NAME_MAX_LENGTH } from "@rakazo/contracts";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import type { MobileBot, MobileGroup } from "./api/api";
import { captureApiRequestContext, rpc } from "./api/api";
import { errorText } from "./api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "./api-request-owner";
import { useI18n } from "./i18n/i18n";

type Draft = {
  key: string;
  group: MobileGroup | null;
  bots: MobileBot[];
  name: string;
  selected: string[];
  error: string | null;
  pending: boolean;
};
const empty = (key: string): Draft => ({
  key,
  group: null,
  bots: [],
  name: "",
  selected: [],
  error: null,
  pending: false,
});
export function useGroupSettings(groupId: string, onSaved: () => void, onRemoved: () => void) {
  const { t } = useI18n();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const key = JSON.stringify([owner, groupId]);
  const activeKey = useRef(key);
  activeKey.current = key;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [draft, setDraft] = useState(() => empty(key));
  const shown = draft.key === key ? draft : empty(key);
  const pending = useRef<string | null>(null);
  const mutation = useRef(0);
  const generation = useRef(0);
  const current = () =>
    mounted.current && activeKey.current === key && mobileRequestOwner() === owner;
  const reload = useCallback(() => {
    let active = true;
    const revision = mutation.current;
    const requestGeneration = ++generation.current;
    const valid = () =>
      active &&
      current() &&
      revision === mutation.current &&
      requestGeneration === generation.current;
    if (pending.current === key) return;
    void captureApiRequestContext()
      .then(async (requestContext) => {
        if (!valid()) return;
        const options = { requestContext, skipSpaceAuthRecovery: true };
        const [groups, bots] = await Promise.all([
          rpc<MobileGroup[]>("groups/list", {}, options),
          rpc<MobileBot[]>("bots/list", {}, options),
        ]);
        if (!valid()) return;
        const group = groups.find((row) => row.id === groupId);
        if (!group) throw new Error(t("Group not found"));
        setDraft((previous) => {
          const old = previous.key === key ? previous : empty(key);
          const previousMembers = old.group?.members.map((row) => row.botId).join(",");
          return {
            ...old,
            group,
            bots: bots.filter((bot) => !bot.archivedAt),
            error: null,
            name: !old.group || old.name === old.group.name ? group.name : old.name,
            selected:
              !old.group || old.selected.join(",") === previousMembers
                ? group.members.map((row) => row.botId)
                : old.selected,
          };
        });
      })
      .catch((cause) => {
        if (valid())
          setDraft((previous) => ({
            ...(previous.key === key ? previous : empty(key)),
            error: errorText(cause, t("Could not load group")),
          }));
      });
    return () => {
      active = false;
    };
  }, [key, groupId, t]);
  useFocusEffect(reload);
  const change = (update: Partial<Draft>) => {
    if (current() && pending.current !== key)
      setDraft((previous) => ({ ...(previous.key === key ? previous : empty(key)), ...update }));
  };
  async function mutate(remove: boolean) {
    if (!current() || !shown.group || pending.current === key) return;
    if (
      !remove &&
      (!shown.name.trim() ||
        shown.name.trim().length > GROUP_NAME_MAX_LENGTH ||
        shown.selected.length < GROUP_MEMBER_MIN ||
        shown.selected.length > GROUP_MEMBER_MAX)
    )
      return;
    pending.current = key;
    mutation.current++;
    setDraft((previous) => ({ ...previous, pending: true, error: null }));
    try {
      const requestContext = await captureApiRequestContext();
      if (!current()) return;
      const options = { requestContext, skipSpaceAuthRecovery: true };
      if (remove) await rpc("groups/remove", { groupId }, options);
      else {
        const input: {
          groupId: string;
          name?: string;
          botIds?: string[];
          expectedBotIds?: string[];
        } = { groupId };
        if (shown.name.trim() !== shown.group.name) input.name = shown.name.trim();
        const previousMembers = shown.group.members.map((member) => member.botId);
        if (shown.selected.join(",") !== previousMembers.join(",")) {
          input.botIds = shown.selected;
          input.expectedBotIds = previousMembers;
        }
        if (input.name || input.botIds) await rpc("groups/update", input, options);
      }
      if (current()) (remove ? onRemoved : onSaved)();
    } catch (cause) {
      if (current())
        setDraft((previous) => ({
          ...previous,
          error: errorText(cause, t(remove ? "Could not delete group" : "Could not save group")),
        }));
    } finally {
      if (pending.current === key) pending.current = null;
      if (current()) setDraft((previous) => ({ ...previous, pending: false }));
    }
  }
  function remove() {
    if (!current() || !shown.group || pending.current === key) return;
    Alert.alert(shown.group.name, t("Delete this group? Bots and their solo threads are kept."), [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Delete"),
        style: "destructive",
        onPress: () => {
          if (current()) void mutate(true);
        },
      },
    ]);
  }
  return {
    ...shown,
    setName: (name: string) => change({ name }),
    setSelected: (selected: string[]) => change({ selected }),
    save: () => mutate(false),
    remove,
    reload,
  };
}
