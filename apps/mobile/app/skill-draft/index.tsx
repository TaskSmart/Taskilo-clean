import { useLingui } from "@lingui/react/macro";
import type { SkillPlaybook } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, usePreventRemove, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsInputRow } from "../../components/settings/settings-group";
import { errorText } from "../../lib/api/user-error";
import { mobileRequestOwner } from "../../lib/api-request-owner";
import { mobileTokens } from "../../lib/appearance/appearance";
import { useSideInsets } from "../../lib/layout/side-insets";
import { announceToScreenReader } from "../../lib/native/announce";
import { native, useThemedStyles } from "../../lib/native/native";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import type { SaveSend } from "../../lib/query/query";
import { formRead, queryClient, rpcQuery, useSave } from "../../lib/query/query";

type Fields = { name: string; playbook: SkillPlaybook };
type TextKey = Exclude<keyof SkillPlaybook, "inputs" | "steps">;
type ListKey = "inputs" | "steps";

/** Review of a skill drafted from a demonstration: nothing is kept until Save. */
export default function SkillDraftReview() {
  const { skillId } = useLocalSearchParams<{ skillId: string }>();
  const { t } = useLingui();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const sideInsets = useSideInsets();
  const read = formRead(rpcQuery("skills/get", { skillId }));
  const skill = useQuery(read, queryClient);
  const [edited, setEdited] = useState<Fields | null>(null);
  const fields: Fields | null =
    edited ?? (skill.data ? { name: skill.data.name, playbook: skill.data.playbook } : null);
  // Set once a save or test run is through; the guard lifts and the screen closes.
  const [closing, setClosing] = useState(false);
  const close = () => setClosing(true);
  useEffect(() => {
    if (closing) router.back();
  }, [closing, router]);
  const write = (next: Fields, send: SaveSend) =>
    send("skills/updateDraft", { skillId, name: next.name, playbook: next.playbook });
  const save = useSave({
    save: async (next: Fields, send) => {
      await write(next, send);
      return send("skills/save", { skillId, name: next.name });
    },
    onSaved: close,
    onFailed: (failure) => announceToScreenReader(errorText(failure, t`Could not save skill`)),
    closesScreen: true,
  });
  const test = useSave({
    save: async (next: Fields, send) => {
      await write(next, send);
      return send("skills/testRun", { skillId });
    },
    onSaved: close,
    onFailed: (failure) => announceToScreenReader(errorText(failure)),
    closesScreen: true,
  });
  const busy = save.pending || test.pending;
  const dirty = edited !== null;
  const [discarding, setDiscarding] = useState(false);
  usePreventRemove((busy || dirty) && !closing && !discarding, ({ repeat }) => {
    if (busy) return;
    const owner = mobileRequestOwner();
    Alert.alert(t`Discard changes?`, undefined, [
      { text: t`Keep editing`, style: "cancel" },
      {
        text: t`Discard`,
        style: "destructive",
        onPress: () => {
          if (owner !== mobileRequestOwner()) return;
          setDiscarding(true);
          repeat();
        },
      },
    ]);
  });
  const savedAlready = skill.data?.status === "saved" && !dirty;
  useScreenHeader({
    title: t`Review skill`,
    action: {
      label: savedAlready ? t`Saved` : t`Save`,
      disabled: !fields || savedAlready,
      busy: save.pending,
      onPress: () => {
        if (!fields) return;
        test.reset();
        save.run(fields);
      },
    },
  });
  const error = save.error
    ? errorText(save.error, t`Could not save skill`)
    : test.error
      ? errorText(test.error)
      : skill.error
        ? errorText(skill.error, t`This draft is unavailable.`)
        : null;
  const setText = (key: TextKey, value: string) =>
    fields && setEdited({ ...fields, playbook: { ...fields.playbook, [key]: value } });
  const setList = (key: ListKey, value: string) =>
    fields && setEdited({ ...fields, playbook: { ...fields.playbook, [key]: value.split("\n") } });
  const textField = (key: TextKey, label: string) =>
    fields ? (
      <SettingsGroup key={key} label={label}>
        <SettingsInputRow
          accessibilityLabel={label}
          editable={!busy}
          multiline
          value={fields.playbook[key]}
          onChangeText={(value) => setText(key, value)}
        />
      </SettingsGroup>
    ) : null;
  const listField = (key: ListKey, label: string) =>
    fields ? (
      <SettingsGroup key={key} label={label}>
        <SettingsInputRow
          accessibilityLabel={label}
          editable={!busy}
          multiline
          value={fields.playbook[key].join("\n")}
          onChangeText={(value) => setList(key, value)}
        />
      </SettingsGroup>
    ) : null;
  return (
    <SafeAreaView edges={["bottom"]} style={styles.screen}>
      <ScrollView
        style={sideInsets}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {!fields && !skill.error ? (
          <ActivityIndicator color={native.secondaryLabel} accessibilityLabel={t`Loading…`} />
        ) : null}
        {skill.data ? <Text style={styles.goal}>{skill.data.goal}</Text> : null}
        {fields ? (
          <SettingsGroup label={t`Name`}>
            <SettingsInputRow
              accessibilityLabel={t`Name`}
              editable={!busy}
              value={fields.name}
              onChangeText={(name) => setEdited({ ...fields, name })}
            />
          </SettingsGroup>
        ) : null}
        {textField("whenToUse", t`When to use`)}
        {listField("inputs", t`Inputs`)}
        {listField("steps", t`Steps`)}
        {textField("howToCheck", t`How to check`)}
        {textField("whatToReturn", t`What to return`)}
        {textField("approvalBoundaries", t`Approval boundaries`)}
        {textField("failureHandling", t`Failure handling`)}
        {error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        ) : null}
        {fields ? (
          <NativeActionButton
            disabled={busy}
            fill={false}
            label={t`Test`}
            onPress={() => {
              save.reset();
              test.run(fields);
            }}
            prominence="secondary"
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    content: { padding: 16, gap: 14 },
    goal: { color: native.secondaryLabel, fontSize: 15, paddingHorizontal: 16 },
    error: { color: mobileTokens().destructive, fontSize: 13 },
  });
}
