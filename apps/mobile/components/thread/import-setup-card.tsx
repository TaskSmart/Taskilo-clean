import type { AgentImportNeed, AgentImportSetupState, MessageBlock } from "@rakazo/contracts";
import {
  importSetupStateInput,
  isImportSetupComplete,
  isImportSetupDone,
  isRetiredImportSetup,
} from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { captureApiRequestContext, rpc } from "../../lib/api/api";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../../lib/api-request-owner";
import { useI18n } from "../../lib/i18n/i18n";
import { useMobileTokens } from "../../lib/native/native";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

export function ImportSetupCard({
  botId,
  block,
}: {
  botId?: string;
  block: Extract<MessageBlock, { kind: "import_setup" }>;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const tokens = useMobileTokens();
  const foreground = useAppForeground();
  const [state, setState] = useState<AgentImportSetupState | null>(null);
  useEffect(() => {
    if (!botId || !foreground || isRetiredImportSetup(block)) return;
    let active = true;
    const owner = mobileRequestOwner();
    const unsubscribe = subscribeMobileRequestOwner(() => {
      active = false;
      setState(null);
    });
    void bestEffort(
      "import setup card  import setup card",
      captureApiRequestContext().then(async (requestContext) => {
        if (!active || owner !== mobileRequestOwner()) return;
        const next = await rpc<AgentImportSetupState>(
          "bots/importSetupState",
          importSetupStateInput(botId, block),
          { requestContext },
        );
        if (active && owner === mobileRequestOwner()) setState(next);
      }),
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [botId, block, foreground]);
  if (isRetiredImportSetup(block)) return null;
  const need = (item: AgentImportNeed): string => {
    switch (item.kind) {
      case "api_key":
        return t("API key for {provider}", { provider: item.provider });
      case "credentials":
        return t("Credentials: {names}", { names: item.names.join(", ") });
      case "env":
        return t("Environment variables: {names}", { names: item.names.join(", ") });
      case "program":
        return t("Program: {name}", { name: item.name });
      case "requires":
        return t("Needs: {names}", { names: item.names.join(", ") });
      case "local_paths":
        return t("Uses paths on your computer");
      case "turn_on":
        return t("Paused");
      case "webhook":
        return t("Connect the webhook");
      case "email_address":
        return t("Set up an email address");
      case "chat_app":
        return t("Connect {provider}", { provider: item.provider });
      case "bundled_files":
        return t("Uses files that are not imported");
    }
  };
  return (
    <View style={{ width: "100%", maxWidth: 420 }}>
      {isImportSetupComplete(block, state) ? (
        <Text style={{ color: tokens.foreground, padding: 16 }}>{t("Setup complete")}</Text>
      ) : (
        <SettingsGroup label={t("Finish setting up")}>
          {block.items.map((item, index) => {
            const done = isImportSetupDone(item, state) === true;
            const detail = done
              ? t("Done")
              : item.kind === "model"
                ? need({ kind: "api_key", provider: item.providerName ?? item.provider })
                : item.kind === "routine"
                  ? t("Paused")
                  : item.needs.map(need).join(", ");
            return (
              <SettingsRow
                key={index}
                title={item.kind === "model" ? item.title : item.name}
                detail={detail}
                chevron={!done && item.kind !== "skill" ? "right" : undefined}
                onPress={
                  done || item.kind === "skill"
                    ? undefined
                    : () => {
                        if (item.kind === "model") router.push("/(settings)/models");
                        else if (item.kind === "mcp")
                          router.push({
                            pathname: "/mcp-servers",
                            params: {
                              serverId: item.serverId,
                              headerNames: item.needs
                                .flatMap((need) => (need.kind === "credentials" ? need.names : []))
                                .join(","),
                              envNames: item.needs
                                .flatMap((need) => (need.kind === "env" ? need.names : []))
                                .join(","),
                            },
                          });
                        else if (botId)
                          router.push({
                            pathname: "/routine",
                            params: { botId, routineId: item.routineId },
                          });
                      }
                }
              />
            );
          })}
        </SettingsGroup>
      )}
    </View>
  );
}
