import type { OrganizationList } from "@rakazo/contracts";
import { organizationLandingSpaceId } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Alert, ScrollView, Text, TextInput, View } from "react-native";
import { NativeActionButton } from "../../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../components/settings/settings-group";
import {
  captureApiRequestContext,
  currentApiBase,
  currentApiEndpointGeneration,
  rpc,
  selectedSpaceId,
} from "../../lib/api/api";
import { selectSpace } from "../../lib/api/api-server";
import { currentSessionGeneration } from "../../lib/api/session";
import { errorText } from "../../lib/api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../lib/api-request-owner";
import { useI18n } from "../../lib/i18n/i18n";
import { native, useMobileTokens } from "../../lib/native/native";
import { useSave } from "../../lib/query/query";

function navigationOwner() {
  return `${currentApiEndpointGeneration()}:${currentSessionGeneration()}:${currentApiBase()}`;
}
export default function OrganizationsScreen() {
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const router = useRouter();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // This state survives the Space-selection remount, including a failed durable write's rollback.
  const [recovery, setRecovery] = useState<{
    owner: string;
    spaceId: string;
    error?: string;
  } | null>(null);
  const [pendingOwner, setPendingOwner] = useState<string | null>(null);
  const attempt = useRef<{ owner: string } | null>(null);
  const currentRecovery = recovery?.owner === navigationOwner() ? recovery : null;
  async function continueRemoval(spaceId: string, expectedOwner: string) {
    if (
      !mounted.current ||
      navigationOwner() !== expectedOwner ||
      attempt.current?.owner === expectedOwner
    )
      return;
    const token = { owner: expectedOwner };
    attempt.current = token;
    setPendingOwner(expectedOwner);
    try {
      if (!(await selectSpace(spaceId))) throw new Error(t("Something went wrong. Try again."));
      if (
        !mounted.current ||
        navigationOwner() !== expectedOwner ||
        selectedSpaceId() !== spaceId ||
        attempt.current !== token
      )
        return;
      router.dismissAll();
      router.replace("/");
      setRecovery(null);
    } catch (reason) {
      if (mounted.current && navigationOwner() === expectedOwner && attempt.current === token)
        setRecovery({
          owner: expectedOwner,
          spaceId,
          error: errorText(reason, t("Something went wrong. Try again.")),
        });
    } finally {
      if (attempt.current === token) {
        attempt.current = null;
        if (mounted.current) setPendingOwner(null);
      }
    }
  }
  if (currentRecovery)
    return (
      <View style={{ padding: 16, gap: 16 }}>
        {currentRecovery.error ? (
          <Text accessibilityRole="alert" style={{ color: tokens.foreground }}>
            {currentRecovery.error}
          </Text>
        ) : null}
        <NativeActionButton
          label={t("Continue")}
          disabled={pendingOwner === currentRecovery.owner}
          onPress={() => void continueRemoval(currentRecovery.spaceId, currentRecovery.owner)}
        />
      </View>
    );
  return (
    <OrganizationsForm
      key={owner}
      owner={owner}
      onRemoved={(spaceId) => {
        const expectedOwner = navigationOwner();
        setRecovery({ owner: expectedOwner, spaceId });
        void continueRemoval(spaceId, expectedOwner);
      }}
    />
  );
}
function OrganizationsForm({
  owner,
  onRemoved,
}: {
  owner: string;
  onRemoved: (spaceId: string) => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  const mounted = useRef(true);
  const history = useRef<Record<string, string>>({});
  const historyKey = useRef("");
  const [data, setData] = useState<OrganizationList | null>(null);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const current = () => mounted.current && mobileRequestOwner() === owner;
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const requestContext = await captureApiRequestContext();
        if (!current() || controller.signal.aborted) return;
        const options = { requestContext, signal: controller.signal, skipSpaceAuthRecovery: true };
        const [next, me] = await Promise.all([
          rpc<OrganizationList>("organizations/list", {}, options),
          rpc<{ userId: string }>("me", {}, options),
        ]);
        if (!current() || controller.signal.aborted) return;
        // SecureStore keys allow letters, digits, dots and hyphens. Encode the endpoint without collisions.
        const endpoint = currentApiBase()
          .split("")
          .map((char) => char.charCodeAt(0).toString(16).padStart(4, "0"))
          .join("");
        historyKey.current = `taskilo.org.${endpoint}.${me.userId}`;
        try {
          const saved: unknown = JSON.parse(
            (await SecureStore.getItemAsync(historyKey.current)) ?? "{}",
          );
          if (saved && typeof saved === "object" && !Array.isArray(saved))
            history.current = Object.fromEntries(
              Object.entries(saved).filter(([, id]) => typeof id === "string"),
            );
        } catch {
          /* A missing history always lands in the accessible default Space. */
        }
        if (current() && !controller.signal.aborted) setData(next);
      } catch (reason) {
        if (current() && !controller.signal.aborted)
          setError(errorText(reason, t("Something went wrong. Try again.")));
      }
    })();
    return () => {
      mounted.current = false;
      controller.abort();
    };
  }, []);
  type Organization = OrganizationList["organizations"][number];
  type Action = { kind: "save" } | { kind: "remove" | "switch"; item: Organization };
  const { pending, run } = useSave({
    save: async (action: Action, send) => {
      if (!current()) return;
      setError(null);
      if (action.kind === "switch") {
        const target = action.item;
        if (!data || target.id === data.activeOrganizationId) return;
        const endpointGeneration = currentApiEndpointGeneration();
        const sessionGeneration = currentSessionGeneration();
        const previous = selectedSpaceId();
        if (previous) history.current[data.activeOrganizationId] = previous;
        const targetSpace = organizationLandingSpaceId(target, history.current);

        if (!(await selectSpace(targetSpace)))
          throw new Error(t("Something went wrong. Try again."));
        if (
          endpointGeneration !== currentApiEndpointGeneration() ||
          sessionGeneration !== currentSessionGeneration() ||
          selectedSpaceId() !== targetSpace
        )
          return;
        if (historyKey.current)
          void bestEffort(
            "organizations set item async",
            SecureStore.setItemAsync(historyKey.current, JSON.stringify(history.current)),
          );
        router.dismissAll();
        router.replace("/");

        return;
      }
      const requestContext = await captureApiRequestContext();
      if (!current()) return;
      const options = { requestContext, skipSpaceAuthRecovery: true };
      const writeOptions = { skipSpaceAuthRecovery: true };
      if (action.kind === "save") {
        if (!name.trim()) return;
        if (renaming)
          await send("organizations/rename", { organizationId: renaming, name }, writeOptions);
        else await send("organizations/create", { name }, writeOptions);
        if (!current()) return;
        setName("");
        setRenaming(null);
        const next = await rpc<OrganizationList>("organizations/list", {}, options);
        if (current()) setData(next);
        return;
      }
      const item = action.item;
      if (!item.canManage) return;
      const result = await send("organizations/remove", { organizationId: item.id }, writeOptions);
      if (!current()) return;
      delete history.current[item.id];
      if (historyKey.current)
        void bestEffort(
          "organizations set item async",
          SecureStore.setItemAsync(historyKey.current, JSON.stringify(history.current)),
        );
      setName("");
      setRenaming(null);
      if (item.id === data?.activeOrganizationId) {
        onRemoved(result.activeSpaceId);
      } else {
        setData(
          (previous) =>
            previous && {
              ...previous,
              organizations: previous.organizations.filter((org) => org.id !== item.id),
            },
        );
        const next = await rpc<OrganizationList>("organizations/list", {}, options);
        if (current()) setData(next);
      }
    },
    onFailed: (reason) => {
      if (current()) setError(errorText(reason, t("Something went wrong. Try again.")));
    },
  });
  function save() {
    run({ kind: "save" });
  }
  function switchTo(item: Organization) {
    run({ kind: "switch", item });
  }
  function remove(item: Organization) {
    run({ kind: "remove", item });
  }
  function confirmRemove(item: OrganizationList["organizations"][number]) {
    if (pending || !current()) return;
    Alert.alert(
      t("Delete organization"),
      t(
        "This permanently deletes all Spaces, bots, files and pages in this organization and cancels its subscriptions.",
      ),
      [
        { text: t("Cancel"), style: "cancel" },
        { text: t("Delete"), style: "destructive", onPress: () => void remove(item) },
      ],
    );
  }
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}
    >
      {error ? (
        <Text accessibilityRole="alert" style={{ color: tokens.foreground }}>
          {error}
        </Text>
      ) : null}
      {!data && !error ? <ActivityIndicator color={tokens.foreground} /> : null}
      {data ? (
        <>
          <SettingsGroup label={t("Organizations")}>
            {data.organizations.map((item) => (
              <View key={item.id} style={{ gap: 8 }}>
                <SettingsRow
                  title={item.name}
                  accessibilityState={{ selected: item.id === data.activeOrganizationId }}
                  value={item.id === data.activeOrganizationId ? t("Active") : undefined}
                  disabled={pending || item.id === data.activeOrganizationId}
                  accessibilityRole="button"
                  onPress={() => void switchTo(item)}
                />
                {item.canManage ? (
                  <NativeActionButton
                    label={t("Rename")}
                    prominence="quiet"
                    disabled={pending}
                    onPress={() => {
                      setRenaming(item.id);
                      setName(item.name);
                      setError(null);
                    }}
                  />
                ) : null}
                {item.canManage && data.organizations.length > 1 ? (
                  <NativeActionButton
                    label={t("Delete organization")}
                    prominence="quiet"
                    disabled={pending}
                    onPress={() => confirmRemove(item)}
                  />
                ) : null}
              </View>
            ))}
          </SettingsGroup>
          <Text style={{ color: tokens.foreground }}>
            {renaming ? t("Rename organization") : t("Create organization")}
          </Text>
          <TextInput
            accessibilityLabel={t("Name")}
            value={name}
            maxLength={60}
            editable={!pending}
            onChangeText={setName}
            autoCapitalize="words"
            style={{
              color: tokens.foreground,
              backgroundColor: native.fill,
              padding: 14,
              borderRadius: 12,
            }}
          />
          <NativeActionButton
            label={renaming ? t("Save") : t("Create organization")}
            disabled={pending || !name.trim()}
            onPress={() => void save()}
          />
          {renaming ? (
            <NativeActionButton
              label={t("Cancel")}
              prominence="quiet"
              disabled={pending}
              onPress={() => {
                setRenaming(null);
                setName("");
              }}
            />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
