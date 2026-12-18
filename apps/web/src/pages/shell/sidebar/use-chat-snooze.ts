import { useLingui } from "@lingui/react/macro";
import type { Bot, Group, Space } from "@rakazo/contracts";
import { createSnoozeQueue } from "@rakazo/core";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createSpaceRpc, selectedSpaceId } from "../../../lib/query/rpc";

export type SnoozeTarget = {
  kind: "bot" | "group";
  id: string;
  spaceId: string;
  snoozedUntil?: string | null;
};
export type SnoozeChat = (chat: SnoozeTarget, until: string | null) => void;

/** Snoozes or unsnoozes a chat in any listed space; the roster moves it at once. */
export function useChatSnooze({
  owner,
  openSpaceId,
  setBots,
  setGroups,
  setSpaces,
  refreshBots,
  onError,
}: {
  owner: string | undefined;
  openSpaceId: string | undefined;
  setBots: Dispatch<SetStateAction<Bot[]>>;
  setGroups: Dispatch<SetStateAction<Group[]>>;
  setSpaces: Dispatch<SetStateAction<Space[]>>;
  refreshBots: () => Promise<void>;
  onError: (message: string) => void;
}): SnoozeChat {
  const { t } = useLingui();
  const [queue] = useState(createSnoozeQueue);
  const current = useRef({ owner, openSpaceId });
  current.current = { owner, openSpaceId };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    (chat, until) => {
      if (!owner) return;
      const selection = selectedSpaceId();
      const isCurrent = () =>
        mounted.current &&
        current.current.owner === owner &&
        current.current.openSpaceId === openSpaceId &&
        selectedSpaceId() === selection;

      const apply = (value: string | null) => {
        const set = <T extends { id: string; snoozedUntil?: string | null }>(chats: T[]) =>
          chats.map((item) => (item.id === chat.id ? { ...item, snoozedUntil: value } : item));
        if (chat.spaceId === openSpaceId) {
          if (chat.kind === "bot") setBots(set);
          else setGroups(set);
        }
        setSpaces((spaces) =>
          spaces.map((space) =>
            space.id !== chat.spaceId
              ? space
              : chat.kind === "bot"
                ? { ...space, bots: set(space.bots) }
                : { ...space, groups: set(space.groups) },
          ),
        );
      };
      const client = createSpaceRpc(chat.spaceId);
      const target = chat.kind === "bot" ? { botId: chat.id } : { groupId: chat.id };
      queue(
        `${owner}:${selection}:${chat.spaceId}:${chat.kind}:${chat.id}`,
        until,
        chat.snoozedUntil ?? null,
        {
          isCurrent,
          send: (value) => client.threads.snooze({ ...target, until: value }),
          apply,
          settled: (failed) => {
            if (failed) onError(t`Could not save`);
            void refreshBots().catch(() => undefined);
          },
        },
      );
    },
    [owner, openSpaceId, setBots, setGroups, setSpaces, refreshBots, onError, t, queue],
  );
}
