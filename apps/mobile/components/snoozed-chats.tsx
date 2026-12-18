import type { SpaceBot, SpaceGroup } from "@rakazo/contracts";
import { chatSnoozed, snoozeWakeDay } from "@rakazo/core";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MobileBot, MobileGroup } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import type { InboxSpace } from "../lib/inbox/inbox-spaces";
import { native, useThemedStyles } from "../lib/native/native";
import { BotAvatar } from "./bots/bot-avatar";
import { GroupAvatar } from "./bots/group-avatar";
import { NativeActionButton } from "./native/native-action-button";

type Chat = MobileBot | MobileGroup | SpaceBot | SpaceGroup;
export function SnoozedChats({
  spaces,
  now,
  snooze,
  openBot,
  openGroup,
}: {
  spaces: InboxSpace[];
  now: number;
  snooze: (kind: "bot" | "group", chat: Chat, until: string | null) => void;
  openBot: (chat: MobileBot | SpaceBot) => void;
  openGroup: (chat: MobileGroup | SpaceGroup) => void;
}) {
  const { t, locale } = useI18n();
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const chats = spaces
    .flatMap((space) => [
      ...space.bots.map((chat) => ({ kind: "bot" as const, chat })),
      ...space.groups.map((chat) => ({ kind: "group" as const, chat })),
    ])
    .filter(({ chat }) => chatSnoozed(chat, now));
  if (!chats.length) return null;
  return (
    <View style={styles.shelf}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.heading}
      >
        <Text style={styles.label}>{t("Snoozed")}</Text>
        <Text style={styles.time}>{chats.length}</Text>
      </Pressable>
      {open
        ? chats.map(({ kind, chat }) => {
            const wake = new Date(chat.snoozedUntil!);
            return (
              <View key={`${kind}:${chat.id}`} style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => (kind === "bot" ? openBot(chat) : openGroup(chat))}
                  style={styles.chat}
                >
                  {kind === "bot" ? (
                    <BotAvatar
                      identity={chat.id}
                      color={chat.color}
                      avatarSet={chat.avatarSet}
                      size={36}
                      status={chat.status}
                    />
                  ) : (
                    <GroupAvatar members={chat.members} size={36} />
                  )}
                  <View style={styles.name}>
                    <Text style={styles.label} numberOfLines={1}>
                      {chat.name}
                    </Text>
                    <Text style={styles.time}>
                      {new Intl.DateTimeFormat(locale, {
                        ...snoozeWakeDay(wake, new Date(now)),
                        hour: "numeric",
                        minute: "2-digit",
                      }).format(wake)}
                    </Text>
                  </View>
                </Pressable>
                <NativeActionButton
                  label={t("Unsnooze")}
                  accessibilityLabel={t("Unsnooze {name}", { name: chat.name })}
                  fill={false}
                  onPress={() => snooze(kind, chat, null)}
                />
              </View>
            );
          })
        : null}
    </View>
  );
}

function createStyles() {
  return StyleSheet.create({
    shelf: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: native.separator,
      marginTop: 12,
    },
    heading: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 14,
      paddingHorizontal: 12,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 6,
      paddingHorizontal: 12,
    },
    chat: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
    name: { flex: 1 },
    label: { color: native.label, fontSize: 16 },
    time: { color: native.secondaryLabel, fontSize: 12 },
  });
}
