import type { BotAvatarSet } from "@rakazo/contracts";
import type { ChildBotBlock } from "@rakazo/core";
import type { ColorTokens } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { MessageMentionsContext } from "../../lib/messages/message-mentions";
import { BotAvatar } from "../bots/bot-avatar";
import { NativeSymbol } from "../native/native-symbol";

const ICON_SIZE = 16;

/** A bot announcement with a link while the bot is available. */
export function BotMention({
  block,
  color,
  avatarSet,
  tokens,
  onOpenBot,
}: {
  block: ChildBotBlock;
  color: string | undefined;
  avatarSet?: BotAvatarSet;
  tokens: ColorTokens;
  onOpenBot: (botId: string, name: string) => void;
}) {
  const live = block.status === "created" && color;
  return (
    <Text
      accessibilityRole={live ? "link" : undefined}
      onPress={live ? () => onOpenBot(block.botId, block.name) : undefined}
      style={{
        color: tokens.foreground,
        fontWeight: "500",
        textDecorationLine: live ? "underline" : "none",
      }}
    >
      {/* An inline view sits on the baseline; this lowers it to centre on the capitals. */}
      <View style={{ width: ICON_SIZE + 5, height: ICON_SIZE, transform: [{ translateY: 3 }] }}>
        {live ? (
          <BotAvatar color={color} avatarSet={avatarSet} identity={block.botId} size={ICON_SIZE} />
        ) : (
          <NativeSymbol
            ios="person"
            android="person-outline"
            size={ICON_SIZE - 2}
            color={tokens.mutedForeground}
          />
        )}
      </View>
      {block.name}
    </Text>
  );
}

/** Lets a reply's text name the bots it announces. */
export function MessageMentions({
  mentions,
  colorOf,
  onOpenBot,
  children,
}: {
  mentions: readonly ChildBotBlock[];
  colorOf: (botId: string) => string | undefined;
  onOpenBot: (botId: string, name: string) => void;
  children: ReactNode;
}) {
  const mentionLink = (id: string) => {
    const block = mentions.find((mention) => mention.botId === id);
    const color = colorOf(id);
    if (block?.status !== "created" || !color) return undefined;
    return {
      open: () => onOpenBot(block.botId, block.name),
    };
  };
  return (
    <MessageMentionsContext.Provider value={mentionLink}>
      {children}
    </MessageMentionsContext.Provider>
  );
}
