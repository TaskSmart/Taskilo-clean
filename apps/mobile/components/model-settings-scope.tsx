import { useEffect, useRef, useState } from "react";
import type { ApiRequestContext, MobileMe } from "../lib/api/api";
import { captureApiRequestContext, currentApiBase, rpc } from "../lib/api/api";
import { currentSessionGeneration } from "../lib/api/session";
import { errorText } from "../lib/api/user-error";
import { useI18n } from "../lib/i18n/i18n";
import { useSave } from "../lib/query/query";
import { SettingsGroup, SettingsSwitch } from "./settings/settings-group";

export function ModelSettingsScope({
  userId,
  spaceId,
  onChange,
  setting = "models",
}: {
  userId: string;
  spaceId: string;
  onChange: () => Promise<void>;
  setting?: "models" | "voice" | "confirmations";
}) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | undefined>();
  const generation = useRef(0);
  const context = useRef<ApiRequestContext | null>(null);
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    const request = ++generation.current;
    setEnabled(null);

    setError(undefined);
    context.current = null;
    void (async () => {
      const requestContext = await captureApiRequestContext(spaceId);
      const me = await rpc<MobileMe>("me", {}, { requestContext });
      if (me.userId !== userId || me.spaceId !== spaceId)
        throw new Error(t("Space changed. Reload settings."));
      const settings = await rpc<string[]>("spaceSettings/overrides", undefined, {
        requestContext,
      });
      if (request !== generation.current) return;
      context.current = requestContext;
      setEnabled(settings.includes(setting));
    })().catch((cause: unknown) => {
      if (request === generation.current) setError(errorText(cause, t("Could not load settings")));
    });
    return () => {
      generation.current += 1;
    };
  }, [userId, spaceId, setting]);
  const { pending: saving, run: save } = useSave({
    target: { scope: "space", spaceId },
    save: async (next: boolean, send) => {
      if (
        !context.current ||
        context.current.apiBase !== currentApiBase() ||
        context.current.sessionGeneration !== currentSessionGeneration()
      )
        throw new Error(t("Space changed. Reload settings."));
      const request = generation.current;
      setError(undefined);
      const settings = await send(
        "spaceSettings/setOverride",
        { setting, enabled: next },
        { skipSpaceAuthRecovery: true },
      );
      if (request !== generation.current) return;
      setEnabled(settings.includes(setting));
      await changed.current();
    },
    onFailed: (cause) => setError(errorText(cause, t("Could not save settings"))),
  });
  return (
    <SettingsGroup footer={error}>
      <SettingsSwitch
        label={
          setting === "confirmations"
            ? t("Use different confirmations in this Space")
            : setting === "voice"
              ? t("Use different voice settings in this Space")
              : t("Use different models in this Space")
        }
        value={enabled === true}
        disabled={enabled === null || saving}
        onChange={(next) => void save(next)}
      />
    </SettingsGroup>
  );
}
