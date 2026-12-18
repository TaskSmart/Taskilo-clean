import type {
  ActionApprovalRule,
  ActionAutoReviewSettings,
  ApprovalMode,
  RpcInput,
} from "@rakazo/contracts";
import { approvalRuleEffectChoices } from "@rakazo/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Text, TextInput, View } from "react-native";
import type { ApiRequestContext, MobileMe } from "../lib/api/api";
import { captureApiRequestContext, rpc } from "../lib/api/api";
import { errorText } from "../lib/api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../lib/api-request-owner";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { ModelSettingsScope } from "./model-settings-scope";
import { NativeActionButton } from "./native/native-action-button";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";
import { MenuPicker, MenuPickerMenu } from "./ui/menu-picker";

export function ConfirmationSettings({ me }: { me: MobileMe }) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const [blockKind, setBlockKind] = useState<"tool" | "connector" | "category" | "site">("tool");
  const [blockValue, setBlockValue] = useState("");

  const [loadedIdentity, setLoadedIdentity] = useState<string | null>(null);
  const [rules, setRules] = useState<ActionApprovalRule[]>([]);
  const [review, setReview] = useState<ActionAutoReviewSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | undefined>();
  const generation = useRef(0);
  const context = useRef<ApiRequestContext | null>(null);
  const identity = JSON.stringify([owner, me.userId, me.spaceId]);
  const activeIdentity = useRef(identity);
  activeIdentity.current = identity;
  const valid = (request: number) =>
    request === generation.current &&
    activeIdentity.current === identity &&
    mobileRequestOwner() === owner;
  async function load(requestContext: ApiRequestContext, request: number) {
    const [nextRules, nextReview] = await Promise.all([
      rpc<ActionApprovalRule[]>(
        "approvalRules/list",
        {},
        { requestContext, skipSpaceAuthRecovery: true },
      ),
      rpc<ActionAutoReviewSettings>(
        "autoReview/get",
        {},
        { requestContext, skipSpaceAuthRecovery: true },
      ),
    ]);
    if (!valid(request)) return;
    setRules(nextRules);
    setReview(nextReview);
    setLoadedIdentity(identity);
  }
  useEffect(() => {
    const request = ++generation.current;
    context.current = null;

    setBlockValue("");
    setBlockKind("tool");
    setLoadedIdentity(null);
    setRules([]);
    setReview(null);
    setLoading(true);

    setError(undefined);
    void (async () => {
      const requestContext = await captureApiRequestContext();
      if (!valid(request)) return;
      const current = await rpc<MobileMe>(
        "me",
        {},
        { requestContext, skipSpaceAuthRecovery: true },
      );
      if (current.userId !== me.userId || current.spaceId !== me.spaceId)
        throw new Error(t("Space changed. Reload settings."));
      if (!valid(request)) return;
      context.current = requestContext;
      await load(requestContext, request);
    })()
      .catch((cause: unknown) => {
        if (valid(request)) setError(errorText(cause, t("Could not load approval rules")));
      })
      .finally(() => {
        if (valid(request)) setLoading(false);
      });
    return () => {
      generation.current += 1;
    };
  }, [identity]);
  type RuleChange = {
    [P in "autoReview/set" | "approvalRules/set" | "approvalRules/remove"]: [P, RpcInput<P>];
  }["autoReview/set" | "approvalRules/set" | "approvalRules/remove"];
  const { pending: saving, run: commit } = useSave({
    save: async ([procedure, input]: RuleChange, send) => {
      const requestContext = context.current;
      const request = generation.current;
      if (!requestContext || loading || !valid(request) || loadedIdentity !== identity) return;
      setError(undefined);
      await send(procedure, input, { skipSpaceAuthRecovery: true });
      if (!valid(request)) return;
      await load(requestContext, request);
      if (valid(request) && procedure === "approvalRules/set" && input.effect === "deny")
        setBlockValue((current) => (current.trim() === input.matchValue ? "" : current));
    },
    onFailed: (cause) => {
      if (valid(generation.current)) setError(errorText(cause, t("Could not save approval rules")));
    },
  });
  function change(...args: RuleChange) {
    commit(args);
  }
  const ready = loadedIdentity === identity;
  const disabled = !ready || loading || saving || !context.current || !review;
  return (
    <>
      <ModelSettingsScope
        key={identity}
        setting="confirmations"
        userId={me.userId}
        spaceId={me.spaceId}
        onChange={async () => {
          if (context.current) await load(context.current, generation.current);
        }}
      />
      <SettingsGroup
        label={t("Action confirmations")}
        footer={
          error ??
          (ready && review?.enabled && !review.checkerAvailable
            ? t("Add a model in Settings to use this.")
            : t("Your rules and mandatory approvals still apply."))
        }
      >
        <MenuPicker
          label={t("Confirmation mode")}
          value={ready ? (review?.mode ?? (review?.enabled ? "auto" : "ask")) : "ask"}
          disabled={disabled}
          choices={[
            { key: "never", label: t("Never ask") },
            { key: "auto", label: t("Auto") },
            { key: "ask", label: t("Ask first") },
          ]}
          onChange={(mode) => {
            if (mode === "never" || mode === "auto" || mode === "ask")
              void change("autoReview/set", { mode: mode as ApprovalMode });
          }}
        />
        <SettingsRow
          title={t("Ask before sending external email")}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() =>
            void change("approvalRules/set", {
              effect: "require_approval",
              matchKind: "category",
              matchValue: "email",
            })
          }
        />
        <SettingsRow
          title={t("Ask before purchases")}
          accessibilityRole="button"
          disabled={disabled}
          onPress={() =>
            void change("approvalRules/set", {
              effect: "require_approval",
              matchKind: "category",
              matchValue: "purchase",
            })
          }
        />
      </SettingsGroup>
      <SettingsGroup
        label={t("Block an action")}
        footer={t("A block overrides allow rules and Auto Review.")}
      >
        <MenuPicker
          label={t("Rule target")}
          value={blockKind}
          disabled={disabled}
          choices={[
            { key: "tool", label: t("Tool") },
            { key: "connector", label: t("Connection") },
            { key: "category", label: t("Category") },
            { key: "site", label: t("Site") },
          ]}
          onChange={(key) => {
            if (key === "tool" || key === "connector" || key === "category" || key === "site")
              setBlockKind(key);
          }}
        />
        <SettingsRow
          title={t("Match value")}
          trailing={
            <TextInput
              accessibilityLabel={t("Match value")}
              value={blockValue}
              editable={!disabled}
              onChangeText={setBlockValue}
              maxLength={256}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                color: tokens.foreground,
                minWidth: 140,
                maxWidth: "65%",
                textAlign: "right",
                paddingVertical: 12,
              }}
            />
          }
        />
        <SettingsRow
          title={t("Block action")}
          accessibilityRole="button"
          disabled={disabled || !blockValue.trim()}
          onPress={() => {
            void change("approvalRules/set", {
              effect: "deny",
              matchKind: blockKind,
              matchValue: blockValue.trim(),
            });
          }}
        />
      </SettingsGroup>
      {ready && rules.length ? (
        <SettingsGroup label={t("Rules")}>
          {rules.map((rule) => (
            <SettingsRow
              key={rule.id}
              title={rule.matchValue}
              detail={
                rule.effect === "deny"
                  ? t("Blocked")
                  : rule.effect === "require_approval"
                    ? t("Ask first")
                    : t("Always allow")
              }
              trailing={
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {approvalRuleEffectChoices(rule).length ? (
                    <MenuPickerMenu
                      label={rule.matchValue}
                      value={rule.effect}
                      disabled={disabled}
                      choices={approvalRuleEffectChoices(rule).map((effect) => ({
                        key: effect,
                        label:
                          effect === "always_allow"
                            ? t("Always allow")
                            : effect === "require_approval"
                              ? t("Ask first")
                              : t("Blocked"),
                        destructive: effect === "deny",
                      }))}
                      onChange={(effect) => {
                        const selected = approvalRuleEffectChoices(rule).find(
                          (choice) => choice === effect,
                        );
                        if (selected && selected !== rule.effect)
                          void change("approvalRules/set", {
                            effect: selected,
                            matchKind: rule.matchKind,
                            matchValue: rule.matchValue,
                          });
                      }}
                    >
                      <View
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={rule.matchValue}
                        accessibilityValue={{
                          text:
                            rule.effect === "always_allow"
                              ? t("Always allow")
                              : rule.effect === "require_approval"
                                ? t("Ask first")
                                : t("Blocked"),
                        }}
                        accessibilityState={{ disabled }}
                        style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }}
                      >
                        <Text style={{ color: tokens.foreground }}>
                          {rule.effect === "always_allow"
                            ? t("Always allow")
                            : rule.effect === "require_approval"
                              ? t("Ask first")
                              : t("Blocked")}
                        </Text>
                      </View>
                    </MenuPickerMenu>
                  ) : null}
                  <NativeActionButton
                    label={t("Remove")}
                    accessibilityLabel={`${t("Remove")}: ${rule.matchValue}`}
                    prominence="destructive"
                    size="compact"
                    disabled={disabled}
                    onPress={() => void change("approvalRules/remove", { id: rule.id })}
                  />
                </View>
              }
            />
          ))}
        </SettingsGroup>
      ) : null}
    </>
  );
}
