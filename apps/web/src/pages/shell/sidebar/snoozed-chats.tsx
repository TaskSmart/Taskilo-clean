import { Trans, useLingui } from "@lingui/react/macro";
import type { Space } from "@rakazo/contracts";
import { chatSnoozed, snoozeWakeDay } from "@rakazo/core";
import { BotAvatar, Button, GroupAvatar } from "@rakazo/ui-web";
import { useState } from "react";
import type { SnoozeChat } from "./use-chat-snooze";

export function SnoozedChats({
  spaces,
  hidden,
  now,
  snooze,
  openSpaceChat,
}: {
  spaces: readonly Pick<Space, "bots" | "groups">[];
  hidden: boolean;
  now: number;
  snooze: SnoozeChat;
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const chats = spaces
    .flatMap((space) => [
      ...space.bots.map((chat) => ({ kind: "bot" as const, chat })),
      ...space.groups.map((chat) => ({ kind: "group" as const, chat })),
    ])
    .filter(({ chat }) => chatSnoozed(chat, now));
  if (!chats.length || hidden) return null;
  return (
    <div className="mt-2 border-t border-border pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-body text-muted-foreground hover:bg-sidebar-accent"
      >
        <span>
          <Trans>Snoozed</Trans>
        </span>
        <span>{chats.length}</span>
      </button>
      {open
        ? chats.map(({ kind, chat }) => {
            const wake = new Date(chat.snoozedUntil!);
            const name = chat.name;
            return (
              <div
                key={`${kind}:${chat.id}`}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1 hover:bg-sidebar-accent"
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 py-1 text-start"
                  onClick={() =>
                    openSpaceChat(
                      chat.spaceId,
                      kind === "bot" ? `/app/${chat.id}` : `/app/g/${chat.id}`,
                    )
                  }
                >
                  {kind === "bot" ? (
                    <BotAvatar
                      color={chat.color}
                      avatarSet={chat.avatarSet}
                      identity={chat.id}
                      size={28}
                      status={chat.status}
                    />
                  ) : (
                    <GroupAvatar members={chat.members} size={28} />
                  )}
                  <span className="min-w-0 flex-1 truncate text-body" dir="auto">
                    {chat.name}
                  </span>
                  <span className="shrink-0 text-label text-muted-foreground">
                    {i18n.date(wake, {
                      ...snoozeWakeDay(wake, new Date(now)),
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t`Unsnooze ${name}`}
                  onClick={() => snooze({ kind, ...chat }, null)}
                >
                  <Trans>Unsnooze</Trans>
                </Button>
              </div>
            );
          })
        : null}
    </div>
  );
}

export type SnoozedChat =
  | { kind: "bot"; chat: Space["bots"][number] }
  | { kind: "group"; chat: Space["groups"][number] };
