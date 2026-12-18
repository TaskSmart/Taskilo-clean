import type { TaskiloMascotClassId } from "@taskilo/brand";
import { TASKILO_COMPANIONS, TASKILO_MASCOT_CLASSES } from "@taskilo/brand";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { BotAvatar } from "./bots/bot-avatar";
import { NativeSymbol } from "./native/native-symbol";

export function CompanionPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const selectedCompanion = TASKILO_COMPANIONS.find(
    (companion) => value === `companion:${companion.id}`,
  );
  const [activeClass, setActiveClass] = useState<TaskiloMascotClassId>(
    selectedCompanion?.mascotClass ?? "originals",
  );

  useEffect(() => {
    if (selectedCompanion) setActiveClass(selectedCompanion.mascotClass);
  }, [selectedCompanion]);

  const mascotClass = TASKILO_MASCOT_CLASSES.find(({ id }) => id === activeClass);

  function selectMascotClass(mascotClassId: TaskiloMascotClassId) {
    setActiveClass(mascotClassId);

    // Treat the class selector as an avatar choice, not only a gallery filter.
    // Keep the current mascot when it already belongs to the selected class.
    if (selectedCompanion?.mascotClass === mascotClassId) return;
    const defaultCompanion = TASKILO_COMPANIONS.find(
      (companion) => companion.mascotClass === mascotClassId,
    );
    if (defaultCompanion) onChange(`companion:${defaultCompanion.id}`);
  }

  return (
    <View accessibilityLabel={t("Mascot")} style={styles.root}>
      <View style={[styles.classSelector, { backgroundColor: tokens.muted }]}>
        {TASKILO_MASCOT_CLASSES.map((candidate) => {
          const selected = candidate.id === activeClass;
          return (
            <Pressable
              key={candidate.id}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => selectMascotClass(candidate.id)}
              style={({ pressed }) => [
                styles.classButton,
                selected ? { backgroundColor: tokens.card } : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.classButtonText,
                  { color: selected ? tokens.foreground : tokens.mutedForeground },
                ]}
              >
                {candidate.name.replace("Taskilo ", "")}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {mascotClass ? (
        <View style={styles.mascotClass}>
          <Text style={[styles.className, { color: tokens.foreground }]}>{mascotClass.name}</Text>
          <Text style={[styles.classDescription, { color: tokens.mutedForeground }]}>
            {mascotClass.description}
          </Text>
          <View accessibilityRole="radiogroup" style={styles.grid}>
            {TASKILO_COMPANIONS.filter((companion) => companion.mascotClass === mascotClass.id).map(
              (companion) => {
                const companionValue = `companion:${companion.id}`;
                const selected = value === companionValue;
                return (
                  <Pressable
                    key={companion.id}
                    accessibilityLabel={`${companion.name}. ${companion.description}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected }}
                    onPress={() => onChange(companionValue)}
                    style={({ pressed }) => [
                      styles.card,
                      {
                        backgroundColor: tokens.card,
                        borderColor: selected ? tokens.primary : tokens.border,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <View style={styles.preview}>
                      <BotAvatar
                        color={companionValue}
                        identity={`companion-picker-${companion.id}`}
                        size={42}
                      />
                    </View>
                    <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>
                      {companion.name}
                    </Text>
                    {selected ? (
                      <View style={styles.selectedIndicator}>
                        <NativeSymbol
                          android="checkmark-circle"
                          color={tokens.primary}
                          ios="checkmark.circle.fill"
                          size={16}
                        />
                      </View>
                    ) : null}
                  </Pressable>
                );
              },
            )}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 16 },
  classSelector: { flexDirection: "row", borderRadius: 12, padding: 3 },
  classButton: { flex: 1, alignItems: "center", borderRadius: 10, paddingVertical: 8 },
  classButtonText: { fontSize: 13, fontWeight: "600" },
  pressed: { opacity: 0.72 },
  mascotClass: { gap: 4 },
  className: { fontSize: 15, fontWeight: "700" },
  classDescription: { fontSize: 12, marginBottom: 7 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: {
    width: "22.75%",
    minHeight: 82,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 4,
    paddingVertical: 7,
  },
  preview: { height: 46, alignItems: "center", justifyContent: "center" },
  name: { maxWidth: "100%", fontSize: 10, fontWeight: "700", marginTop: 1 },
  selectedIndicator: { position: "absolute", right: 3, bottom: 3 },
});
