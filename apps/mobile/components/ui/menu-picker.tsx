import { MenuView } from "@expo/ui/community/menu";
import type { ReactElement } from "react";
import { cloneElement, useState } from "react";
import type { ViewProps } from "react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  native,
  useMobileTokens,
  useResolvedAppearance,
  useThemedStyles,
} from "../../lib/native/native";

import { ProviderLogo, providerLogoSource } from "../models/provider-logo";
import { NativeSymbol } from "../native/native-symbol";

import { Chevron } from "./row-accessories";

export type MenuPickerChoice = {
  key: string;
  label: string;
  logo?: string | null;
  destructive?: boolean;
  /** Shown but not choosable. */
  disabled?: boolean;
};

/** Native choice menu shared by rows with different layouts. */
export function MenuPickerMenu({
  label,
  choices,
  value,
  onChange,
  disabled = false,
  children,
}: {
  label: string;
  choices: readonly MenuPickerChoice[];
  value: string;
  onChange: (key: string) => void;
  disabled?: boolean;
  children: ReactElement<ViewProps>;
}) {
  const colorScheme = useResolvedAppearance();
  // Native menu hosts size to their contents, so measure outside the host.
  const [width, setWidth] = useState<number>();
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={menuStyles.fullWidth}
      pointerEvents={disabled ? "none" : "auto"}
      accessibilityState={{ disabled }}
    >
      <MenuView
        style={menuStyles.fullWidth}
        actions={[
          ...choices
            .filter((choice) => !choice.destructive)
            .map((choice) => ({
              // MenuView reports an empty id as the title, so prefix keys to keep "" distinct.
              id: `choice:${choice.key}`,
              title: choice.label,
              image: providerLogoSource(choice.logo),
              state: choice.key === value ? ("on" as const) : ("off" as const),
              attributes: { disabled: disabled || choice.disabled },
            })),
          // Destructive choices are actions, not values: their own section, without a checkmark.
          ...destructive(choices, disabled),
        ]}
        colorScheme={colorScheme}
        onPressAction={(event) => {
          const id = event.nativeEvent.event;
          if (!disabled && id.startsWith("choice:")) onChange(id.slice("choice:".length));
        }}
        title={label}
      >
        {cloneElement(children, { style: [children.props.style, menuStyles.fullWidth, { width }] })}
      </MenuView>
    </View>
  );
}

function destructive(choices: readonly MenuPickerChoice[], disabled: boolean) {
  const actions = choices
    .filter((choice) => choice.destructive)
    .map((choice) => ({
      id: `choice:${choice.key}`,
      title: choice.label,
      attributes: { disabled, destructive: true },
    }));
  return actions.length
    ? [{ id: "destructive", title: "", displayInline: true, subactions: actions }]
    : [];
}

const menuStyles = StyleSheet.create({
  fullWidth: { alignSelf: "stretch" },
});

/**
 * A list row that opens a native menu of choices; the current one carries the system checkmark.
 * With `onPress` it pushes a list instead, for choices too many for a menu.
 */
export function MenuPicker({
  label,
  choices,
  value,
  placeholder,
  onChange,
  onPress,
  divider = false,
  plain = false,
  leading,
  showLabel = true,
  disabled = false,
}: {
  label: string;
  choices: readonly MenuPickerChoice[];
  value: string;
  placeholder?: string;
  onChange: (key: string) => void;
  onPress?: () => void;
  divider?: boolean;
  plain?: boolean;
  leading?: ReactElement;
  showLabel?: boolean;
  disabled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const tokens = useMobileTokens();
  const rowStyle = [styles.row, plain && { paddingHorizontal: 0, minHeight: 44 }];
  const plainText = plain && {
    color: tokens.foreground,
    fontSize: leading ? 16 : 14,
    fontWeight: leading ? ("600" as const) : ("400" as const),
  };
  const selected = choices.find((choice) => choice.key === value);
  const current = selected?.label ?? placeholder ?? choices[0]?.label ?? "";
  const row = {
    accessibilityLabel: label,
    accessibilityRole: "button",
    accessibilityValue: { text: current },
    accessible: true,
  } as const;
  const content = (
    <>
      {leading ? <View style={{ marginEnd: 4 }}>{leading}</View> : null}
      {showLabel ? <Text style={[styles.label, plainText]}>{label}</Text> : null}
      <View style={[styles.selection, !showLabel && styles.selectionStart]}>
        {selected?.logo !== undefined ? <ProviderLogo asset={selected.logo} /> : null}
        <Text numberOfLines={1} style={[styles.value, plainText]}>
          {current}
        </Text>
      </View>
      {onPress ? (
        <Chevron />
      ) : (
        <NativeSymbol
          android="chevron-expand"
          color={native.tertiaryLabel}
          ios="chevron.up.chevron.down"
          size={13}
        />
      )}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        {...row}
        onPress={onPress}
        style={({ pressed }) => [rowStyle, divider && styles.divider, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  const menu = (
    <MenuPickerMenu
      choices={choices}
      disabled={disabled}
      label={label}
      onChange={onChange}
      value={value}
    >
      <View {...row} style={[rowStyle, disabled && styles.disabled]}>
        {content}
      </View>
    </MenuPickerMenu>
  );
  return divider ? <View style={styles.divider}>{menu}</View> : menu;
}

function createStyles() {
  return StyleSheet.create({
    row: {
      minHeight: 52,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    divider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: native.separator,
    },
    label: {
      color: native.label,
      fontSize: 16,
    },
    selection: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-end",
      gap: 6,
    },
    selectionStart: { justifyContent: "flex-start" },
    value: {
      flexShrink: 1,
      color: native.secondaryLabel,
      fontSize: 16,
    },
    pressed: {
      backgroundColor: native.fillPressed,
    },
    disabled: { opacity: 0.4 },
  });
}
