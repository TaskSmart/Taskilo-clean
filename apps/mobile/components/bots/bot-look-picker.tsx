import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BOT_COLOR_LIST, resolveBotAvatarSet } from "@rakazo/contracts";
import {
  botLookState,
  botLookWithColor,
  botLookWithShape,
  botLookWithTaskiloType,
  SUPERBOT_AVATAR_SHAPE_KEYS,
  superbotAvatarSvg,
  TASKILO_BOT_COLOR_LIST,
  taskiloBotAvatarSvg,
} from "@rakazo/core";
import { avatarChoices } from "@rakazo/i18n/avatar";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { useMobileTokens } from "../../lib/native/native";
import { MenuPicker } from "../ui/menu-picker";

export function BotLookPicker({
  value,
  avatarSet,
  disabled = false,
  onAvatarSetChange,
  onChange,
}: {
  value: string;
  avatarSet: BotAvatarSet;
  onAvatarSetChange: (next: BotAvatarSet) => void;
  /** While the look is being saved, so what is shown stays what is saved. */
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const {
    photo,
    shapeIndex: shape,
    taskiloType,
    color,
    defaultLook,
  } = botLookState(value, avatarSet);
  const taskilo = avatarSet === "rakazo";
  const options = avatarChoices(taskiloType);
  const { echo, styles, accessories, personalities } = options;
  const choose = (choices: typeof styles | typeof personalities, key?: string) => {
    const next = choices.find((item) => item.key === key);
    if (next) onChange(botLookWithTaskiloType(color, next.type));
  };
  const colors = taskilo ? TASKILO_BOT_COLOR_LIST : BOT_COLOR_LIST;

  return (
    <View style={{ gap: 20 }}>
      <MenuPicker
        plain
        label={t`Icon set`}
        disabled={disabled}
        choices={[
          { key: "organic", label: t`Original` },
          { key: "rakazo", label: t`Taskilo` },
        ]}
        value={avatarSet}
        onChange={(next) => {
          if (next !== avatarSet) onAvatarSetChange(resolveBotAvatarSet(next));
        }}
      />
      {taskilo && (
        <MenuPicker
          plain
          label={t`Style`}
          disabled={disabled}
          value={echo?.style ?? ""}
          placeholder=""
          choices={styles}
          onChange={(key) => choose(styles, key)}
        />
      )}
      {taskilo ? (
        <>
          <View>
            <Label>{t`Accessories`}</Label>
            <View
              accessibilityRole="radiogroup"
              accessibilityLabel={t`Accessories`}
              style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 6 }}
            >
              {accessories.map(({ key, label, type }) => (
                <View key={key} style={{ width: "25%", alignItems: "center" }}>
                  <Choice
                    label={label}
                    selected={type === taskiloType}
                    disabled={disabled}
                    onPress={() => onChange(botLookWithTaskiloType(color, type))}
                  >
                    <SvgXml xml={taskiloBotAvatarSvg(color, type)} width={40} height={40} />
                  </Choice>
                </View>
              ))}
            </View>
          </View>
          <MenuPicker
            plain
            disabled={disabled}
            label={t`Personality`}
            value={echo?.personality ?? ""}
            placeholder=""
            choices={personalities}
            onChange={(key) => choose(personalities, key)}
          />
        </>
      ) : (
        <View>
          <View
            style={{
              flexDirection: "row",
              alignItems: "baseline",
              justifyContent: "space-between",
            }}
          >
            <Label>{t`Shape`}</Label>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: defaultLook, disabled }}
              disabled={disabled}
              onPress={() => {
                if (!defaultLook) onChange(color);
              }}
              style={{ padding: 8 }}
            >
              <Text style={{ color: tokens.mutedForeground }}>{t`Default`}</Text>
            </Pressable>
          </View>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t`Shape`}
            style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10 }}
          >
            {SUPERBOT_AVATAR_SHAPE_KEYS.map((key, index) => (
              <View key={key} style={{ width: "25%", alignItems: "center" }}>
                <Choice
                  disabled={disabled}
                  label={t`Shape ${ph({ number: index + 1 })}`}
                  selected={shape === index}
                  onPress={() => onChange(botLookWithShape(color, index))}
                >
                  <SvgXml xml={superbotAvatarSvg(color, key, index)} width={36} height={36} />
                </Choice>
              </View>
            ))}
          </View>
        </View>
      )}
      <View>
        <Label>{t`Color`}</Label>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={t`Color`}
          style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 4 }}
        >
          {colors.map(({ hex, name }, index) => {
            const selected =
              !photo && color.toLowerCase() === hex.toLowerCase() && (!taskilo || !!taskiloType);
            return (
              <View key={hex} style={{ width: "16.66%", alignItems: "center" }}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel={taskilo ? name : t`Color ${ph({ number: index + 1 })}`}
                  accessibilityState={{ checked: selected, disabled }}
                  disabled={disabled}
                  onPress={() => onChange(botLookWithColor(value, hex, avatarSet))}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    padding: 3,
                    borderWidth: 2,
                    borderColor: selected ? tokens.foreground : "transparent",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      borderRadius: 20,
                      backgroundColor: hex,
                      borderWidth: 1,
                      borderColor: tokens.border,
                    }}
                  />
                </Pressable>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function Label({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return (
    <Text style={{ color: tokens.mutedForeground, fontSize: 14, marginBottom: 8 }}>{children}</Text>
  );
}

function Choice({
  disabled,
  label,
  selected,
  onPress,
  children,
}: {
  disabled: boolean;
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        padding: 4,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: selected ? tokens.foreground : "transparent",
      }}
    >
      {children}
    </Pressable>
  );
}
