import type { SpaceBot, SpaceGroup } from "@rakazo/contracts";
import { createSnoozeQueue } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import type { MobileBot, MobileGroup } from "./api/api";
import {
  captureApiRequestContext,
  currentApiBase,
  currentApiEndpointGeneration,
  rpc,
  selectedSpaceId,
} from "./api/api";
import type { MobileSpace } from "./api/mobile-types";
import { currentSessionGeneration } from "./api/session";
import { errorText } from "./api/user-error";
import { t } from "./i18n/i18n";

export function useChatSnooze({
  owner,
  openSpaceId,
  setBots,
  setGroups,
  setSpaces,
  refresh,
}: {
  owner: string | undefined;
  openSpaceId: string | undefined;
  setBots: Dispatch<SetStateAction<MobileBot[]>>;
  setGroups: Dispatch<SetStateAction<MobileGroup[]>>;
  setSpaces: Dispatch<SetStateAction<MobileSpace[]>>;
  refresh: () => Promise<void>;
}) {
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
    (
      kind: "bot" | "group",
      chat: MobileBot | MobileGroup | SpaceBot | SpaceGroup,
      until: string | null,
    ) => {
      if (!owner || !chat.spaceId) return;
      const spaceId = chat.spaceId;
      const selection = selectedSpaceId();
      const session = currentSessionGeneration();
      const endpoint = currentApiEndpointGeneration();
      const apiBase = currentApiBase();
      const isCurrent = () =>
        mounted.current &&
        current.current.owner === owner &&
        current.current.openSpaceId === openSpaceId &&
        selection === selectedSpaceId() &&
        session === currentSessionGeneration() &&
        endpoint === currentApiEndpointGeneration() &&
        apiBase === currentApiBase();
      const apply = (value: string | null) => {
        const patch = <T extends { id: string; snoozedUntil?: string | null }>(items: T[]) =>
          items.map((item) => (item.id === chat.id ? { ...item, snoozedUntil: value } : item));
        if (chat.spaceId === openSpaceId) {
          if (kind === "bot") setBots(patch);
          else setGroups(patch);
        }
        setSpaces((spaces) =>
          spaces.map((space) =>
            space.id !== chat.spaceId
              ? space
              : kind === "bot"
                ? { ...space, bots: patch(space.bots) }
                : { ...space, groups: patch(space.groups) },
          ),
        );
      };
      queue(
        `${owner}:${session}:${endpoint}:${selection}:${chat.spaceId}:${kind}:${chat.id}`,
        until,
        chat.snoozedUntil ?? null,
        {
          isCurrent,
          apply,
          send: async (value) => {
            const context = await captureApiRequestContext();
            if (!isCurrent()) return;
            await rpc(
              "threads/snooze",
              { ...(kind === "bot" ? { botId: chat.id } : { groupId: chat.id }), until: value },
              {
                requestContext: {
                  ...context,
                  headers: { ...context.headers, "x-rakazo-space-id": spaceId },
                },
              },
            );
          },
          settled: (failed) => {
            if (failed) Alert.alert(t("Could not save"), errorText(failed.error, t("Try again.")));
            void bestEffort("use chat snooze refresh", refresh());
          },
        },
      );
    },
    [owner, openSpaceId, setBots, setGroups, setSpaces, refresh, queue],
  );
}
