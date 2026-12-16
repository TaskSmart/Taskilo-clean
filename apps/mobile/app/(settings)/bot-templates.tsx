import { useLingui } from "@lingui/react/macro";
import { COACH_TEMPLATE_ID } from "@rakazo/contracts";
import { matchesCoachTemplate } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, ScrollView, Text } from "react-native";
import { BotTemplateIcon } from "../../components/bots/bot-template-icon";
import {
  SettingsGroup,
  SettingsInputRow,
  SettingsRow,
} from "../../components/settings/settings-group";
import { botTemplateCopy } from "../../lib/bots/bot-template-copy";
import { useSideInsets } from "../../lib/layout/side-insets";
import { useMobileTokens } from "../../lib/native/native";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";

export default function BotTemplatesScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  const sideInsets = useSideInsets();
  const [search, setSearch] = useState("");
  const templates = useScreenQuery(rpcQuery("bots/templates"));
  const query = search.toLocaleLowerCase().trim();
  const keywords = t`fitness, training, exercise, workout, nutrition, meal, food, calories, running, cardio, steps, health`;
  const matches = (templates.data ?? []).flatMap((template) => {
    const { name, summary } = botTemplateCopy(template);
    return `${name} ${summary}`.toLocaleLowerCase().includes(query) ||
      matchesCoachTemplate(template.id, query, keywords)
      ? [{ id: template.id, name, summary }]
      : [];
  });
  // Coach is listed only in a Space no one else can open, so say where it is.
  const coachElsewhere =
    !(templates.data ?? []).some(({ id }) => id === COACH_TEMPLATE_ID) &&
    matchesCoachTemplate(COACH_TEMPLATE_ID, query, keywords);

  return (
    <ScrollView
      style={sideInsets}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}
    >
      <SettingsGroup>
        <SettingsInputRow
          accessibilityLabel={t`Search templates`}
          placeholder={t`Search templates`}
          maxLength={120}
          value={search}
          onChangeText={setSearch}
        />
      </SettingsGroup>
      {templates.isPending ? <ActivityIndicator accessibilityLabel={t`Loading…`} /> : null}
      {templates.error ? (
        <SettingsGroup footer={templates.error.message}>
          <SettingsRow title={t`Retry`} onPress={() => void templates.refetch()} />
        </SettingsGroup>
      ) : templates.data ? (
        matches.length ? (
          <SettingsGroup>
            {matches.map(({ id, name, summary }) => (
              <SettingsRow
                key={id}
                title={name}
                detail={summary}
                leading={<BotTemplateIcon id={id} />}
                chevron="right"
                onPress={() => router.push({ pathname: "/bot-template", params: { id } })}
              />
            ))}
          </SettingsGroup>
        ) : query ? (
          <SettingsGroup
            footer={
              coachElsewhere
                ? t`Coach is available in a private space.`
                : t`No templates match your search.`
            }
          >
            <SettingsRow title={t`Clear search`} onPress={() => setSearch("")} />
          </SettingsGroup>
        ) : (
          <Text style={{ color: tokens.mutedForeground }}>{t`No templates available.`}</Text>
        )
      ) : null}
    </ScrollView>
  );
}
