import type {
  ModelCatalogEntry,
  ModelCredential,
  ModelRoleChoice,
  ModelRoleSettings,
  ModelRoleView,
  ThinkingLevel,
} from "@rakazo/contracts";
import {
  connectedBackupOptions,
  MAX_MODEL_BACKUPS,
  modelRoleChoiceKey,
  modelRoleThinkingLevels,
  withConnectionName,
} from "@rakazo/contracts";
import { createModelRoleSettings } from "@rakazo/core";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ApiRequestContext, MobileMe } from "../lib/api/api";
import { captureApiRequestContext, currentApiBase, rpc } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import { modelLogoAsset } from "../lib/models/model-logo";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";
import { MenuPicker } from "./ui/menu-picker";

export function ApprovalModelSettings({
  me,
  catalog,
  credentials,
}: {
  me: MobileMe;
  catalog: ModelCatalogEntry[];
  credentials: ModelCredential[];
}) {
  const { t } = useI18n();
  const apiBase = currentApiBase();
  const controller = useMemo(() => {
    let captured: Promise<ApiRequestContext> | null = null;
    let scope: "account" | "space" | undefined;
    const context = () =>
      (captured ??= (async () => {
        const requestContext = await captureApiRequestContext();
        const current = await rpc<MobileMe>("me", {}, { requestContext });
        if (current.userId !== me.userId || current.spaceId !== me.spaceId)
          throw new Error(t("Space changed. Reload settings."));
        return requestContext;
      })().catch((error) => {
        captured = null;
        throw error;
      }));
    return createModelRoleSettings(
      {
        load: async () => {
          const requestContext = await context();
          const result = await rpc<{ spaceOverride: boolean }>(
            "models/settings",
            {},
            { requestContext },
          );
          scope = result.spaceOverride ? "space" : "account";
          return rpc<ModelRoleView>(
            "models/role",
            { role: "approval", expectedUserId: me.userId, scope },
            { requestContext },
          );
        },
        catalog: async () => catalog,
        save: async (patch) =>
          rpc<ModelRoleView>(
            "models/setRole",
            { ...patch, role: "approval", expectedUserId: me.userId, scope },
            { requestContext: await context() },
          ),
      },
      JSON.stringify([apiBase, me.userId, me.spaceId, "approval"]),
    );
  }, [apiBase, me.userId, me.spaceId]);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => {
    void controller.load();
  }, [controller]);
  const options = connectedBackupOptions(catalog, credentials);
  const optionLabel = (option: (typeof options)[number]) =>
    withConnectionName(option.label, option.connectionName);
  const settings = state.settings;
  const disabled = state.busy || state.stale || !settings;
  const save = (patch: Partial<ModelRoleSettings>) => {
    if (!disabled) void controller.save(patch);
  };
  const key = (choice: ModelRoleChoice) => modelRoleChoiceKey(choice);
  const label = (choice: ModelRoleChoice) => {
    const option = options.find((row) => key(row) === key(choice));
    return option ? optionLabel(option) : `${choice.modelId} (${t("Unavailable")})`;
  };
  function picker(choice: ModelRoleChoice | null, index?: number) {
    const value = choice ? key(choice) : "";
    const levels = modelRoleThinkingLevels(catalog, credentials, choice);
    const update = (next: ModelRoleChoice | null) => {
      if (index === undefined) save({ primary: next });
      else if (next && settings)
        save({ backups: settings.backups.map((row, i) => (i === index ? next : row)) });
    };
    return (
      <>
        <MenuPicker
          label={
            index === undefined
              ? t("Approval model")
              : t("Fallback model {number}", { number: index + 1 })
          }
          disabled={disabled}
          value={value}
          choices={[
            ...(index === undefined ? [{ key: "", label: t("Deployment default") }] : []),
            ...(choice && !options.some((option) => key(option) === value)
              ? [{ key: value, label: label(choice), logo: modelLogoAsset(choice) ?? null }]
              : []),
            ...options.map((option) => ({
              key: key(option),
              label: optionLabel(option),
              logo: modelLogoAsset({ ...option, modelLabel: option.label }) ?? null,
            })),
          ]}
          onChange={(value) => {
            const option = options.find((row) => key(row) === value);
            update(
              option
                ? {
                    provider: option.provider,
                    modelId: option.modelId,
                    credentialId: option.credentialId,
                    thinkingLevel: null,
                  }
                : null,
            );
          }}
        />
        {choice && levels.length ? (
          <MenuPicker
            label={t("Reasoning effort")}
            disabled={disabled}
            value={choice.thinkingLevel ?? ""}
            choices={[
              { key: "", label: t("Default") },
              ...levels.map((level) => ({
                key: level,
                label: t(
                  {
                    off: "Off",
                    minimal: "Minimal",
                    low: "Low",
                    medium: "Medium",
                    high: "High",
                    xhigh: "Extra high",
                    max: "Maximum",
                  }[level],
                ),
              })),
            ]}
            onChange={(value) =>
              update({ ...choice, thinkingLevel: (value || null) as ThinkingLevel | null })
            }
          />
        ) : null}
      </>
    );
  }
  return (
    <>
      <SettingsGroup label={t("Approval models")} footer={state.error ?? undefined}>
        {picker(settings?.primary ?? null)}
        {state.stale ? (
          <SettingsRow title={t("Retry")} onPress={() => void controller.load()} />
        ) : null}
        {(settings?.backups.length ?? 0) < MAX_MODEL_BACKUPS ? (
          <MenuPicker
            label={t("Add approval fallback")}
            disabled={disabled}
            value=""
            choices={[
              { key: "", label: t("Add fallback…") },
              ...options
                .filter(
                  (option) =>
                    !settings?.backups.some((choice) => key(choice) === key(option)) &&
                    (!settings?.primary || key(settings.primary) !== key(option)),
                )
                .map((option) => ({
                  key: key(option),
                  label: optionLabel(option),
                  logo: modelLogoAsset({ ...option, modelLabel: option.label }) ?? null,
                })),
            ]}
            onChange={(value) => {
              const choice = options.find((option) => key(option) === value);
              if (choice && settings)
                save({
                  backups: [
                    ...settings.backups,
                    {
                      provider: choice.provider,
                      modelId: choice.modelId,
                      credentialId: choice.credentialId,
                    },
                  ],
                });
            }}
          />
        ) : null}
      </SettingsGroup>
      {settings?.backups.map((choice, index) => (
        <SettingsGroup key={key(choice)}>
          {picker(choice, index)}
          {index > 0 ? (
            <SettingsRow
              title={t("Move up")}
              disabled={disabled}
              onPress={() => {
                const backups = [...settings.backups];
                [backups[index - 1], backups[index]] = [backups[index]!, backups[index - 1]!];
                save({ backups });
              }}
            />
          ) : null}
          <SettingsRow
            title={t("Remove")}
            disabled={disabled}
            destructive
            onPress={() => save({ backups: settings.backups.filter((_, i) => i !== index) })}
          />
        </SettingsGroup>
      ))}
    </>
  );
}
