import type { PluginPart } from "@rakazo/contracts";
import { submitPluginUrl } from "@rakazo/contracts";
import {
  CONNECTION_CATALOG_PAGE_SIZE,
  matchesPluginQuery,
  matchesWordPrefixes,
  PLUGIN_CATEGORIES,
  pluginCategory,
} from "@rakazo/core";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { NativeActionButton } from "../../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../../components/settings/settings-group";
import { MenuPicker } from "../../../components/ui/menu-picker";
import { currentApiBase } from "../../../lib/api/api";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../../lib/api-request-owner";
import { mobileTokens } from "../../../lib/appearance/appearance";
import { useI18n } from "../../../lib/i18n/i18n";
import {
  PluginMarketplaceController,
  pluginSourceHref,
} from "../../../lib/integrations/plugin-marketplace";
import { native, useThemedStyles } from "../../../lib/native/native";
import { useAppForeground } from "../../../lib/platform/app-foreground";

type Selection = NonNullable<ReturnType<PluginMarketplaceController["getSnapshot"]>["selection"]>;
export default function PluginMarketplaceRoute() {
  const params = useLocalSearchParams<{
    source?: string;
    installedSource?: string;
    name?: string;
    skillsOnly?: string;
  }>();
  const initialSelection: Selection | null =
    typeof params.source === "string" && params.source.length <= 2048
      ? {
          source: params.source,
          installedSource:
            typeof params.installedSource === "string"
              ? params.installedSource.slice(0, 2048)
              : params.source,
          name: typeof params.name === "string" ? params.name.slice(0, 200) : "",
        }
      : null;
  const skillsOnly = params.skillsOnly === "1";
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  return (
    <FocusedMarketplace
      key={`${owner}/${JSON.stringify(initialSelection)}/${skillsOnly}`}
      owner={owner}
      initialSelection={initialSelection}
      skillsOnly={skillsOnly}
    />
  );
}
function FocusedMarketplace({
  owner,
  initialSelection,
  skillsOnly,
}: {
  owner: string;
  initialSelection: Selection | null;
  skillsOnly: boolean;
}) {
  const lastSelection = useRef<Selection | null>(initialSelection);
  const [controller, setController] = useState<PluginMarketplaceController | null>(null);
  useFocusEffect(
    useCallback(() => {
      const next = new PluginMarketplaceController(owner);
      let ready = false;
      setController(next);
      void next.load().then(() => {
        if (!next.current() || next.getSnapshot().reload) return;
        ready = true;
        if (lastSelection.current) void next.open(lastSelection.current);
      });
      return () => {
        if (ready) lastSelection.current = next.getSnapshot().selection;
        next.dispose();
      };
    }, [owner]),
  );
  return controller ? (
    <MarketplaceContent
      controller={controller}
      skillsOnly={skillsOnly}
      direct={Boolean(initialSelection)}
    />
  ) : (
    <ActivityIndicator />
  );
}
function MarketplaceContent({
  controller,
  skillsOnly,
  direct,
}: {
  controller: PluginMarketplaceController;
  skillsOnly: boolean;
  direct: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const foreground = useAppForeground();
  useEffect(() => {
    if (foreground) void controller.load();
  }, [controller, foreground]);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const { t } = useI18n();
  const router = useRouter();
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [visibleCount, setVisibleCount] = useState(CONNECTION_CATALOG_PAGE_SIZE);
  useEffect(() => setVisibleCount(CONNECTION_CATALOG_PAGE_SIZE), [query, category]);
  const detail = controller.detail;
  const install = controller.install;
  const parts = controller.parts;
  const busy = state.pending || !controller.current();
  const categoryLabels = {
    productivity: t("Productivity"),
    communication: t("Communication"),
    sales: t("Sales & CRM"),
    marketing: t("Marketing"),
    finance: t("Finance"),
    people: t("Recruiting & HR"),
    design: t("Design"),
    code: t("Developer"),
    data: t("Data"),
    ops: t("Security & Ops"),
  };
  const visible = state.catalog.filter((entry) => {
    const name = pluginCategory(entry);
    return (
      (!skillsOnly || entry.skillCount > 0) &&
      (!category || (category === "other" ? !name : name === category)) &&
      matchesPluginQuery(entry, query, name ? categoryLabels[name] : "")
    );
  });
  const installed = state.installs.filter(
    (row) =>
      (!skillsOnly || (Array.isArray(row.config.skills) && row.config.skills.length > 0)) &&
      matchesWordPrefixes(row.name, query),
  );
  async function changeParts(next: PluginPart[]) {
    await controller.setParts(next);
    if (
      direct &&
      controller.current() &&
      !controller.getSnapshot().selection &&
      !controller.getSnapshot().reload
    )
      router.back();
  }
  function remove(next: PluginPart[]) {
    if (!controller.current() || busy || state.reload) return;
    Alert.alert(t("Confirm removal"), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: () => {
          if (controller.current()) void changeParts(next);
        },
      },
    ]);
  }
  function toggle(part: PluginPart) {
    if (parts.includes(part)) remove(parts.filter((value) => value !== part));
    else void changeParts([...parts, part]);
  }
  const href =
    detail && state.selection
      ? pluginSourceHref(
          install?.source ?? state.preview?.installedSource ?? state.selection.installedSource,
          detail.resolvedSha,
        )
      : null;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      {state.error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {state.error}
        </Text>
      ) : null}
      {state.reload ? (
        <NativeActionButton
          label={t("Reload")}
          disabled={busy}
          prominence="secondary"
          onPress={() => void controller.load()}
        />
      ) : null}
      {state.loading ? <ActivityIndicator accessibilityLabel={t("Loading…")} /> : null}
      {state.selection ? (
        <>
          <NativeActionButton
            label={t("Back")}
            disabled={busy}
            prominence="plain"
            onPress={() => {
              if (!controller.current()) return;
              if (direct) router.back();
              else controller.close();
            }}
          />
          <Text accessibilityRole="header" style={styles.title}>
            {detail?.name ?? state.selection.name}
          </Text>
          {state.previewLoading ? <ActivityIndicator accessibilityLabel={t("Loading…")} /> : null}
          {!detail && !state.previewLoading ? (
            <NativeActionButton
              label={t("Preview")}
              disabled={busy}
              onPress={() => void controller.open(state.selection!)}
            />
          ) : null}
          {detail ? (
            <>
              <Text style={styles.secondary}>{detail.description}</Text>
              <Text selectable style={styles.secondary}>
                {detail.resolvedSha.slice(0, 12)}
              </Text>
              {href ? (
                <NativeActionButton
                  label={t("View source")}
                  prominence="plain"
                  onPress={() => {
                    if (controller.current()) void Linking.openURL(href);
                  }}
                />
              ) : null}
              {!skillsOnly ? (
                <SettingsGroup label={t("Tools")}>
                  {detail.mcpServers.map((server) => (
                    <SettingsRow key={server.name} title={server.name} detail={server.endpoint} />
                  ))}
                  <View style={styles.actions}>
                    <NativeActionButton
                      label={parts.includes("connector") ? t("Remove tools") : t("Connect tools")}
                      disabled={
                        busy ||
                        state.reload ||
                        !detail.mcpServers.length ||
                        (!install && !state.preview?.pinnedSource)
                      }
                      prominence={parts.includes("connector") ? "secondary" : "primary"}
                      onPress={() => toggle("connector")}
                    />
                  </View>
                </SettingsGroup>
              ) : null}
              <SettingsGroup label={t("Skills")}>
                {detail.skills.map((skill) => (
                  <View key={skill.name} style={styles.skill}>
                    <Text style={styles.name}>{skill.name}</Text>
                    <Text style={styles.secondary}>{skill.description}</Text>
                    {skill.files?.map((path) => (
                      <Text key={path} selectable style={styles.secondary}>
                        {path}
                      </Text>
                    ))}
                    {install && parts.includes("skills") ? (
                      <NativeActionButton
                        label={t("View skill")}
                        disabled={busy}
                        prominence="plain"
                        onPress={() => void controller.readSkill(skill.name)}
                      />
                    ) : null}
                  </View>
                ))}
                <View style={styles.actions}>
                  <NativeActionButton
                    label={parts.includes("skills") ? t("Remove skills") : t("Add skills")}
                    disabled={
                      busy ||
                      state.reload ||
                      !detail.skills.length ||
                      (!install && !state.preview?.pinnedSource)
                    }
                    prominence={parts.includes("skills") ? "secondary" : "primary"}
                    onPress={() => toggle("skills")}
                  />
                </View>
              </SettingsGroup>
              {detail.skipped.length || detail.builtinNames?.length ? (
                <SettingsGroup label={t("Not added")}>
                  {detail.skipped.map((item, index) => (
                    <SettingsRow
                      key={`${item.name}/${index}`}
                      title={item.name}
                      detail={item.reason}
                    />
                  ))}
                  {detail.builtinNames?.map((name) => (
                    <SettingsRow key={name} title={name} detail={t("Built-in skill")} />
                  ))}
                </SettingsGroup>
              ) : null}
              {install && !skillsOnly
                ? state.servers
                    .filter((server) => server.installId === install.id)
                    .map((server) => {
                      const connected =
                        state.connected.includes(server.id) || server.oauthStatus === "connected";
                      return (
                        <SettingsGroup key={server.id} label={server.name}>
                          <View style={styles.actions}>
                            <NativeActionButton
                              label={connected ? t("Connected") : t("Sign in")}
                              disabled={busy || state.reload || connected}
                              prominence="secondary"
                              onPress={() => void controller.signIn(server)}
                            />
                            {state.botId ? (
                              <NativeActionButton
                                label={
                                  state.assigned.includes(server.id)
                                    ? t("Added")
                                    : t("Use in this bot")
                                }
                                disabled={
                                  busy || state.reload || state.assigned.includes(server.id)
                                }
                                onPress={() => void controller.enable(server)}
                              />
                            ) : null}
                            <NativeActionButton
                              label={t("Manage MCP servers")}
                              disabled={busy}
                              prominence="plain"
                              onPress={() => {
                                if (controller.current())
                                  router.push({
                                    pathname: "/mcp-servers",
                                    params: { serverId: server.id },
                                  });
                              }}
                            />
                          </View>
                        </SettingsGroup>
                      );
                    })
                : null}
              {state.recipe ? (
                <View style={styles.skill}>
                  <Text accessibilityRole="header" style={styles.name}>
                    {state.recipe.name}
                  </Text>
                  {state.recipe.content === null ? (
                    <ActivityIndicator accessibilityLabel={t("Loading…")} />
                  ) : (
                    <Text selectable style={styles.instructions}>
                      {state.recipe.content}
                    </Text>
                  )}
                </View>
              ) : null}
              {install && !skillsOnly ? (
                <NativeActionButton
                  label={t("Remove plugin")}
                  disabled={busy || state.reload}
                  prominence="destructive"
                  onPress={() => remove([])}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <>
          <SettingsGroup label={t("From GitHub")}>
            <View style={styles.skill}>
              <TextInput
                accessibilityLabel={t("From GitHub")}
                placeholder="https://github.com/owner/repository"
                placeholderTextColor={native.secondaryLabel}
                value={source}
                onChangeText={setSource}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                maxLength={2048}
                editable={!busy}
                style={styles.input}
              />
              <NativeActionButton
                label={t("Preview")}
                disabled={busy || !source.trim()}
                prominence="secondary"
                onPress={() =>
                  void controller.open({
                    source: source.trim(),
                    installedSource: source.trim(),
                    name: source.trim(),
                  })
                }
              />
            </View>
          </SettingsGroup>
          <NativeActionButton
            label={t("Submit a plugin")}
            prominence="secondary"
            onPress={() => {
              if (controller.current())
                void Linking.openURL(submitPluginUrl(currentApiBase())).catch(() =>
                  Alert.alert(t("Submit a plugin"), t("Could not open link")),
                );
            }}
          />
          <TextInput
            accessibilityLabel={t("Search plugins")}
            placeholder={t("Search plugins")}
            placeholderTextColor={native.secondaryLabel}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            style={styles.input}
          />
          <MenuPicker
            label={t("Category")}
            choices={[
              { key: "", label: t("All") },
              ...PLUGIN_CATEGORIES.map((name) => ({ key: name, label: categoryLabels[name] })),
              { key: "other", label: t("Other") },
            ]}
            value={category}
            onChange={setCategory}
          />
          {state.unavailable ? (
            <Text style={styles.secondary}>
              {t("Some plugin catalogs are unavailable. You can still import from GitHub.")}
            </Text>
          ) : null}
          {installed.length ? (
            <SettingsGroup label={t("Installed plugins")}>
              {installed.map((row) => (
                <SettingsRow
                  key={row.id}
                  title={row.name}
                  value={t("Added")}
                  chevron="right"
                  disabled={busy}
                  onPress={() =>
                    void controller.open({
                      source: row.source,
                      installedSource: row.source,
                      name: row.name,
                    })
                  }
                />
              ))}
            </SettingsGroup>
          ) : null}
          <SettingsGroup>
            {visible.slice(0, visibleCount).map((entry) => (
              <SettingsRow
                key={entry.id}
                title={entry.displayName}
                detail={entry.description}
                chevron="right"
                disabled={busy}
                onPress={() =>
                  void controller.open({
                    source: entry.source,
                    installedSource: entry.installedSource,
                    name: entry.displayName,
                  })
                }
              />
            ))}
          </SettingsGroup>
          {visible.length > visibleCount ? (
            <NativeActionButton
              label={t("Show more")}
              prominence="secondary"
              onPress={() => setVisibleCount((count) => count + CONNECTION_CATALOG_PAGE_SIZE)}
            />
          ) : null}
          {!state.loading && !installed.length && !visible.length ? (
            <Text style={styles.secondary}>{t("No plugins found")}</Text>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}
function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    content: {
      padding: 16,
      paddingBottom: 40,
      gap: 16,
      width: "100%",
      maxWidth: 850,
      alignSelf: "center",
    },
    title: { fontSize: 24, fontWeight: "700", color: native.label },
    name: { fontSize: 16, fontWeight: "600", color: native.label },
    secondary: { fontSize: 14, lineHeight: 20, color: native.secondaryLabel },
    error: { color: tokens.destructive, fontSize: 14 },
    input: {
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: native.groupedCell,
      color: native.label,
      fontSize: 16,
    },
    actions: { padding: 16, gap: 12 },
    skill: { padding: 16, gap: 8 },
    instructions: { fontFamily: "monospace", fontSize: 13, lineHeight: 20, color: native.label },
  });
}
