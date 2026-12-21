import { t } from "@lingui/core/macro";
import type { ImperativeRouter, NativeStackNavigationOptions } from "expo-router";
import { Pressable, View } from "react-native";
import { iosAtLeast } from "../../../lib/native/native-controls";
import { NativeSymbol } from "../../native/native-symbol";

export function openInvite(router: ImperativeRouter) {
  router.push("/invite");
}

export function openBotMeetings(router: ImperativeRouter, botId: string) {
  router.push({ pathname: "/meetings", params: { botId } });
}

/**
 * A chat header's right side: the group's settings button in a group, the invite gift in a bot
 * chat when the account can invite, and Meetings in a bot chat. The chat route declares the
 * actions when the screen is created so the title is centred from the first frame.
 */
export function threadHeaderRight({
  inGroup,
  readOnly,
  color,
  onGroupSettings,
  onToday,
  onMeetings,
  onInvite,
}: {
  inGroup: boolean;
  readOnly: boolean;
  color: string;
  onGroupSettings: () => void;
  onToday?: () => void;
  onMeetings?: () => void;
  onInvite?: () => void;
}): NativeStackNavigationOptions {
  const actions = inGroup
    ? ([
        {
          label: t`Group settings`,
          ios: "gearshape",
          android: "settings-outline",
          onPress: onGroupSettings,
        },
      ] as const)
    : [
        ...(onToday
          ? ([
              { label: t`Today`, ios: "calendar", android: "calendar-outline", onPress: onToday },
            ] as const)
          : []),
        ...(onMeetings
          ? ([
              {
                label: t`Meetings`,
                ios: "video",
                android: "videocam-outline",
                onPress: onMeetings,
              },
            ] as const)
          : []),
        ...(onInvite
          ? ([
              {
                label: t`Invite a friend`,
                ios: "gift",
                android: "gift-outline",
                onPress: onInvite,
              },
            ] as const)
          : []),
      ];
  // Undefined, not an empty list, so an older iOS header keeps a Restore button set elsewhere.
  if (readOnly || !actions.length) {
    return { headerRight: undefined, unstable_headerRightItems: undefined };
  }
  return {
    ...(iosAtLeast(26)
      ? {
          unstable_headerRightItems: () =>
            actions.map(({ label, ios, onPress }) => ({
              type: "button" as const,
              label,
              accessibilityLabel: label,
              icon: { type: "sfSymbol" as const, name: ios },
              onPress,
            })),
        }
      : { unstable_headerRightItems: undefined }),
    headerRight: () => (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
        {actions.map(({ label, ios, android, onPress }) => (
          <Pressable
            key={ios}
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={8}
            onPress={onPress}
          >
            <NativeSymbol ios={ios} android={android} size={21} color={color} />
          </Pressable>
        ))}
      </View>
    ),
  };
}
