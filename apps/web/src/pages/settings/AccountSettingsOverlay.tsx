import { Trans, useLingui } from "@lingui/react/macro";
import type {
  AccountChatPreferencesPatch,
  AccountSecurity,
  BotAvatarSet,
  SignInProvider,
  Space,
} from "@rakazo/contracts";
import { BotAvatarSetSchema } from "@rakazo/contracts";
import {
  accountDisplay,
  BOT_STYLE_PREVIEWS,
  displayName,
  localTimezone,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  sameTimeZone,
} from "@rakazo/core";
import {
  BotAvatar,
  Button,
  Field,
  FieldLabel,
  Input,
  Label,
  OptionSelect,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Globe } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { AccountAccess, LinkSsoRow } from "../../components/account/AccountAccess";
import { PasskeySettings } from "../../components/account/PasskeySettings";
import { SuccessPop } from "../../components/ai/primitives";
import { ComputerProviderSettings } from "../../components/computers/ComputerProviderSettings";
import {
  ComputersUnavailableHint,
  computersAreUnavailable,
} from "../../components/computers/ComputersUnavailableHint";
import { DesktopUpdateSection } from "../../components/DesktopUpdates";
import { AccountDataSettings } from "../../components/settings/AccountDataSettings";
import { ApiKeysSettings } from "../../components/settings/ApiKeysSettings";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { TrustedLinkSitesSettings } from "../../components/settings/TrustedLinkSitesSettings";
import { authClient } from "../../lib/auth/auth";
import { fetchAuthCapabilities } from "../../lib/auth/auth-capabilities";
import { usePasskeysSupported } from "../../lib/auth/passkeys";
import { toolActivityPreference } from "../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../lib/composer/composer-enter-to-send-pref";
import { getActiveUiLocale, setUiLocale } from "../../lib/locale/i18n";
import { keepTimezone } from "../../lib/locale/kept-timezone";
import { timezoneOptions } from "../../lib/locale/local-timezone";
import type { UiLocale } from "../../lib/locale/ui-locale";
import { UI_LOCALE_LABELS, UI_LOCALES } from "../../lib/locale/ui-locale";
import { desktopBridge } from "../../lib/platform/desktop";
import type { BotsSidebarDensity } from "../../lib/preferences/bots-sidebar-density-pref";
import { botsSidebarDensityPreference } from "../../lib/preferences/bots-sidebar-density-pref";
import {
  chatPreferencesQuery,
  deviceChatPreferences,
  useChatPreferences,
} from "../../lib/preferences/chat-preferences";
import { remoteImagesPreference } from "../../lib/preferences/remote-images-preference";
import type { AppearancePreference } from "../../lib/preferences/ui-appearance";
import { getUiAppearancePreference, setUiAppearance } from "../../lib/preferences/ui-appearance";
import { useQueryUserId, useSave, useSpaceQueries } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { authErrorText } from "../../lib/query/user-error";
import { useEventListener } from "../../lib/use-event-listener";
import { AppIconPicker } from "./AppIconPicker";

export type SettingsGeneralProps = {
  email?: string | null;
  name: string;
  onNameSaved?: () => Promise<void>;
  /** The user's saved IANA timezone, or null before one is set. */
  timezone?: string | null;
  onTimezoneChange?: (timezone: string, client: RpcClient) => Promise<void>;
  onAccountImported?: (spaces: Space[]) => void;
  onImportAgent?: () => void;
};

export function GeneralSettingsPanels({
  email,
  name,
  onNameSaved,
  timezone = null,
  onTimezoneChange,
  onAccountImported,
  onImportAgent,
}: SettingsGeneralProps) {
  const { t } = useLingui();
  const account = accountDisplay({ name, email }, t`You`);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const nameSave = useSave({
    save: async (nextName: string) => {
      const result = await authClient.updateUser({ name: nextName }).catch(() => {
        throw new Error(t`Could not update name`);
      });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not update name`));
      // The shell shows the name too, so it refreshes even after this panel is gone.
      void Promise.resolve()
        .then(() => onNameSaved?.())
        .catch(() => undefined);
    },
    onSaved: () => setEditingName(false),
  });
  const namePending = nameSave.pending;
  const nameId = useId();
  const shownNameError = nameSave.error?.message ?? nameError;
  function saveName() {
    const nextName = nameDraft.trim();
    if (namePending || !nextName || nextName.length > 80) return;
    nameSave.reset();
    if (!displayName(nextName, "")) {
      setNameError(t`Could not update name`);
      return;
    }
    setNameError(null);
    // Nothing to save, so close without a request that could only fail.
    if (nextName === (account.label === email ? "" : displayName(name, ""))) {
      setEditingName(false);
      return;
    }
    nameSave.run(nextName);
  }
  const [accountSecurity, setAccountSecurity] = useState<AccountSecurity | null>(null);
  const [locale, setLocale] = useState<UiLocale>(() => getActiveUiLocale());
  const localeRequestRef = useRef(0);
  const [appearance, setAppearance] = useState<AppearancePreference>(() =>
    getUiAppearancePreference(),
  );
  const sidebarDensity = botsSidebarDensityPreference.use();
  const sidebarDensityLabelId = useId();
  const botStyleLabelId = useId();
  const streamRepliesId = useId();
  const showToolActivity = toolActivityPreference.use();
  const showToolActivityId = useId();
  const enterToSend = composerEnterToSendPreference.use();
  const enterToSendId = useId();
  const notificationSoundsId = useId();
  const composerModelId = useId();
  const loadRemoteImages = remoteImagesPreference.use();
  const loadRemoteImagesId = useId();
  const timezoneId = useId();
  const showPassword = Boolean(
    accountSecurity?.hasPassword && accountSecurity.passwordChangeEnabled !== false,
  );
  const [providers, setProviders] = useState<SignInProvider[]>([]);
  const passkeysSupported = usePasskeysSupported();
  useEffect(() => {
    let active = true;
    void fetchAuthCapabilities()
      .then((value) => {
        if (active) setProviders(value.providers ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const unlinkedProviders = accountSecurity?.linkedProviderIds
    ? providers.filter(
        (provider) =>
          provider.id !== "oidc" && !accountSecurity.linkedProviderIds?.includes(provider.id),
      )
    : [];
  const canLinkSso = Boolean(accountSecurity?.sso && !accountSecurity.ssoLinked);
  const queries = useSpaceQueries();
  const queryUserId = useQueryUserId();
  const queryClient = useQueryClient();
  const meRead = chatPreferencesQuery(queries, queryUserId);
  const { data: me, isLoading: loadingAccount } = useQuery(meRead);
  const botStyle = useSave({
    save: async (botAvatarSet: BotAvatarSet, client) => {
      const saved = await client.preferences.update({ botAvatarSet });
      queryClient.setQueryData(
        meRead.queryKey,
        (current) => current && { ...current, botAvatarSet: saved.botAvatarSet },
      );
    },
    stale: [meRead.queryKey],
  });
  const botAvatarSet = botStyle.pending ? botStyle.input : me?.botAvatarSet;
  const chat = useChatPreferences(me?.chatPreferences);
  const chatSave = useSave({
    save: async (chatPreferences: AccountChatPreferencesPatch, client) => {
      const saved = await client.preferences.update({ chatPreferences });
      queryClient.setQueryData(
        meRead.queryKey,
        (current) => current && { ...current, chatPreferences: saved.chatPreferences },
      );
    },
    stale: [meRead.queryKey],
  });
  const chatSaveDisabled = chatSave.pending || loadingAccount;
  function changeChatPreference(key: keyof typeof deviceChatPreferences, value: boolean) {
    if (me?.chatPreferences) chatSave.run({ [key]: value });
    else deviceChatPreferences[key].set(value);
  }
  const deviceTimezone = localTimezone();
  const timezoneSave = useSave({
    save: async (next: string, client) => {
      await onTimezoneChange?.(next, client);
      // A zone picked by hand answers the device's prompt too, so it does not ask right after,
      // even when Settings closed while it saved.
      const device = localTimezone();
      if (queryUserId && !sameTimeZone(next, device))
        keepTimezone(queryUserId, { device, account: next });
    },
    // Usage is grouped by day in the account's timezone.
    stale: [queries.usage.breakdown.key()],
  });
  const timezonePending = timezoneSave.pending;
  const selectedTimezone = timezone ?? deviceTimezone;
  function chooseLocale(next: UiLocale) {
    if (next === locale) return;
    const requestId = ++localeRequestRef.current;
    setLocale(next);
    void setUiLocale(next).then((activated) => {
      if (requestId !== localeRequestRef.current) return;
      setLocale(activated);
    });
  }
  function chooseTimezone(next: string) {
    if (!onTimezoneChange || timezonePending || next === timezone) return;
    timezoneSave.run(next);
  }
  return (
    <div className="space-y-8">
      <SettingsGroup>
        <SettingsRow
          label={
            <span className="flex items-center gap-2">
              <Globe aria-hidden="true" className="size-4 text-muted-foreground" />
              <Trans>Language</Trans>
            </span>
          }
          control={<UiLocalePicker value={locale} onChange={chooseLocale} />}
        />
      </SettingsGroup>
      <SettingsGroup title={<Trans>Account</Trans>} data-testid="account-card">
        {editingName ? (
          <form
            className="space-y-3 px-4 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              saveName();
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (!namePending) setEditingName(false);
              }
            }}
          >
            <Field>
              <FieldLabel htmlFor={nameId}>
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                id={nameId}
                autoComplete="name"
                autoFocus
                maxLength={80}
                value={nameDraft}
                disabled={namePending}
                onChange={(event) => {
                  setNameDraft(event.target.value);
                  setNameError(null);
                  nameSave.reset();
                }}
              />
            </Field>
            {shownNameError ? (
              <p role="alert" className="text-body-sm text-destructive">
                {shownNameError}
              </p>
            ) : null}
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={namePending || !nameDraft.trim()}>
                <Trans>Save</Trans>
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={namePending}
                onClick={() => setEditingName(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
            </div>
          </form>
        ) : (
          <SettingsRow
            label={
              <>
                <p className="break-words">{account.label}</p>
                {email && account.label !== email ? (
                  <p className="mt-0.5 break-words text-body-sm text-muted-foreground">{email}</p>
                ) : null}
              </>
            }
            control={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setNameDraft(account.label === email ? "" : displayName(name, ""));
                  setNameError(null);
                  nameSave.reset();
                  setEditingName(true);
                }}
              >
                <Trans>Edit</Trans>
              </Button>
            }
          />
        )}
      </SettingsGroup>

      <SettingsGroup title={<Trans>Preferences</Trans>}>
        <SettingsRow
          label={<Trans>Appearance</Trans>}
          control={
            <AppearancePicker
              value={appearance}
              onChange={(next) => {
                setAppearance(next);
                setUiAppearance(next);
              }}
            />
          }
        />
        <SettingsRow
          label={
            <span id={botStyleLabelId}>
              <Trans>Bot style</Trans>
            </span>
          }
          control={
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
                {botAvatarSet ? (
                  <div
                    aria-hidden="true"
                    className="flex items-center gap-1"
                    data-testid="bot-style-preview"
                  >
                    {BOT_STYLE_PREVIEWS[botAvatarSet].map((color) => (
                      <BotAvatar key={color} color={color} avatarSet={botAvatarSet} size={28} />
                    ))}
                  </div>
                ) : null}
                <ToggleGroup
                  aria-labelledby={botStyleLabelId}
                  data-testid="bot-style-select"
                  disabled={loadingAccount || botStyle.pending}
                  value={botAvatarSet ? [botAvatarSet] : []}
                  onValueChange={([next]) => {
                    const set = BotAvatarSetSchema.safeParse(next);
                    if (set.success && set.data !== botAvatarSet) botStyle.run(set.data);
                  }}
                  spacing={1}
                  variant="segmented"
                  className="grid min-w-0 grid-cols-2"
                >
                  <ToggleGroupItem value="organic">
                    <Trans>Original</Trans>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="rakazo">
                    <Trans>Taskilo</Trans>
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              {botStyle.error ? (
                <p role="alert" className="text-body-sm text-destructive">
                  {t`Couldn't update bot style`}
                </p>
              ) : null}
            </div>
          }
        />
        <AppIconPicker />
        <SettingsRow
          label={
            <span id={sidebarDensityLabelId}>
              <Trans>Sidebar density</Trans>
            </span>
          }
          control={
            <ToggleGroup
              aria-labelledby={sidebarDensityLabelId}
              data-testid="bots-sidebar-density-select"
              value={[sidebarDensity]}
              onValueChange={([next]) => {
                if (next) botsSidebarDensityPreference.set(next as BotsSidebarDensity);
              }}
              spacing={1}
              variant="segmented"
              className="grid min-w-0 grid-cols-2"
            >
              <ToggleGroupItem value="comfortable" data-testid="bots-sidebar-density-comfortable">
                <Trans>Comfortable</Trans>
              </ToggleGroupItem>
              <ToggleGroupItem value="compact" data-testid="bots-sidebar-density-compact">
                <Trans>Compact</Trans>
              </ToggleGroupItem>
            </ToggleGroup>
          }
        />
        {onTimezoneChange ? (
          <div data-testid="timezone-settings">
            <SettingsRow
              label={
                <span id={timezoneId}>
                  <Trans>Timezone</Trans>
                </span>
              }
              control={
                <OptionSelect
                  aria-labelledby={timezoneId}
                  data-testid="timezone-select"
                  value={selectedTimezone}
                  disabled={timezonePending}
                  options={timezoneOptions(selectedTimezone).map((zone) => ({
                    value: zone,
                    label: zone.replaceAll("_", " "),
                  }))}
                  onValueChange={(zone) => chooseTimezone(zone)}
                  className="w-56 max-w-full"
                />
              }
            >
              {!sameTimeZone(selectedTimezone, deviceTimezone) ? (
                <div className="mt-2 flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-auto max-w-full py-1.5 text-left whitespace-normal"
                    disabled={timezonePending}
                    data-testid="timezone-use-device"
                    onClick={() => chooseTimezone(deviceTimezone)}
                  >
                    <Trans comment="Switches the saved timezone to this device's, e.g. 'Use Pacific/Auckland'">
                      Use {deviceTimezone.replaceAll("_", " ")}
                    </Trans>
                  </Button>
                </div>
              ) : null}
              {timezoneSave.error ? (
                <p role="alert" className="mt-2 text-right text-body-sm text-destructive">
                  {t`Couldn't update your timezone`}
                </p>
              ) : null}
            </SettingsRow>
          </div>
        ) : null}
      </SettingsGroup>

      <SettingsGroup title={<Trans>Chat</Trans>}>
        <SettingsRow
          label={
            <Label htmlFor={enterToSendId} className="text-body font-normal text-foreground">
              <Trans>Send with Enter</Trans>
            </Label>
          }
          control={
            <Switch
              id={enterToSendId}
              data-testid="composer-enter-to-send-toggle"
              checked={enterToSend}
              onCheckedChange={(checked) => composerEnterToSendPreference.set(checked)}
            />
          }
        />
        <SettingsRow
          label={
            <Label htmlFor={composerModelId} className="text-body font-normal text-foreground">
              <Trans>Model picker in chat</Trans>
            </Label>
          }
          control={
            <Switch
              id={composerModelId}
              data-testid="composer-model-picker-toggle"
              checked={chat.composerModelPicker}
              disabled={chatSaveDisabled}
              onCheckedChange={(checked) => changeChatPreference("composerModelPicker", checked)}
            />
          }
        />
        <SettingsRow
          label={
            <Label htmlFor={streamRepliesId} className="text-body font-normal text-foreground">
              <Trans>Stream replies</Trans>
            </Label>
          }
          control={
            <Switch
              id={streamRepliesId}
              data-testid="response-streaming-toggle"
              checked={chat.streamReplies}
              disabled={chatSaveDisabled}
              onCheckedChange={(checked) => changeChatPreference("streamReplies", checked)}
            />
          }
        />
        <SettingsRow
          label={
            <Label htmlFor={showToolActivityId} className="text-body font-normal text-foreground">
              <Trans>Show tool activity</Trans>
            </Label>
          }
          control={
            <Switch
              id={showToolActivityId}
              data-testid="tool-activity-toggle"
              checked={showToolActivity}
              onCheckedChange={(checked) => toolActivityPreference.set(checked)}
            />
          }
        />
        <SettingsRow
          label={
            <Label htmlFor={loadRemoteImagesId} className="text-body font-normal text-foreground">
              <Trans>Load web images automatically</Trans>
            </Label>
          }
          control={
            <Switch
              id={loadRemoteImagesId}
              data-testid="remote-images-toggle"
              checked={loadRemoteImages}
              onCheckedChange={(checked) => remoteImagesPreference.set(checked)}
            />
          }
        />
      </SettingsGroup>

      {desktopBridge() && me?.chatPreferences?.notificationSounds !== undefined ? (
        <SettingsGroup title={<Trans>Notifications</Trans>}>
          <SettingsRow
            label={
              <Label
                htmlFor={notificationSoundsId}
                className="text-body font-normal text-foreground"
              >
                <Trans>Sound for alerts that need attention</Trans>
              </Label>
            }
            control={
              <Switch
                id={notificationSoundsId}
                checked={me.chatPreferences.notificationSounds}
                disabled={chatSaveDisabled}
                onCheckedChange={(notificationSounds) => chatSave.run({ notificationSounds })}
              />
            }
          />
        </SettingsGroup>
      ) : null}

      {chatSave.error ? (
        <p role="alert" className="text-body-sm text-destructive">{t`Could not save`}</p>
      ) : null}

      <TrustedLinkSitesSettings />

      {showPassword || canLinkSso || passkeysSupported || unlinkedProviders.length > 0 ? (
        <SettingsGroup title={<Trans>Security</Trans>}>
          {showPassword ? <ChangePasswordRow email={email} /> : null}
          {canLinkSso ? (
            <LinkSsoRow
              provider={
                accountSecurity?.sso ? { id: "oidc", name: accountSecurity.sso.name } : undefined
              }
              onSecurity={setAccountSecurity}
            />
          ) : null}
          {unlinkedProviders.map((provider) => (
            <LinkSsoRow key={provider.id} provider={provider} onSecurity={setAccountSecurity} />
          ))}
          <PasskeySettings />
        </SettingsGroup>
      ) : null}

      <ApiKeysSettings />

      <SettingsGroup title={<Trans>Data</Trans>} data-testid="account-data">
        <AccountDataSettings onImported={onAccountImported} onImportAgent={onImportAgent} />
        <AccountAccess onSecurity={setAccountSecurity} />
      </SettingsGroup>
    </div>
  );
}

export function ComputerSettingsPanel({
  sandboxProvider,
  onSandboxProviderChange,
  onRecoveryDismissed,
  canConfigureComputers = false,
  computerSettingsEnabled = false,
}: {
  sandboxProvider?: string | null;
  onSandboxProviderChange?: (sandboxProvider: string) => void;
  onRecoveryDismissed?: () => void;
  canConfigureComputers?: boolean;
  computerSettingsEnabled?: boolean;
}) {
  // Once shown, the hint stays mounted so a successful check can show its confirmation.
  const unavailable = computersAreUnavailable(sandboxProvider);
  const [hintShown, setHintShown] = useState(unavailable);
  if (unavailable && !hintShown) setHintShown(true);
  return (
    <div
      data-testid="computers-setup-settings"
      className="rounded-xl border border-border px-4 py-4 [&>form:first-child]:mt-0"
    >
      {hintShown ? (
        <ComputersUnavailableHint
          className="text-body-sm leading-relaxed text-muted-foreground"
          sandboxProvider={sandboxProvider}
          onRecovered={onSandboxProviderChange}
          onRecoveryDismissed={onRecoveryDismissed}
        />
      ) : null}
      {/* The server decides what an account may change, including removing keys it saved. */}
      {computerSettingsEnabled && (canConfigureComputers || sandboxProvider) ? (
        <ComputerProviderSettings
          scope={canConfigureComputers ? "deployment" : "account"}
          onProviderChange={onSandboxProviderChange}
        />
      ) : null}
    </div>
  );
}

export function UpdatesSettingsPanel() {
  return (
    <div className="space-y-5">
      <DesktopUpdateSection />
    </div>
  );
}

function ChangePasswordRow({ email }: { email?: string | null }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [saved, setSaved] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const change = useSave({
    save: async (passwords: { currentPassword: string; newPassword: string }) => {
      const result = await authClient
        .changePassword({ ...passwords, revokeOtherSessions: true })
        .catch(() => {
          throw new Error(t`Could not reach the server`);
        });
      if (result.error) throw new Error(authErrorText(result.error, t`Could not change password`));
    },
    onSaved: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setOpen(false);
      setSaved(true);
    },
  });
  const pending = change.pending;
  const error = change.error?.message ?? (mismatch ? t`Passwords do not match` : null);
  function changePassword() {
    if (pending) return;
    change.reset();
    if (newPassword !== confirmation) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    setSaved(false);
    change.run({ currentPassword, newPassword });
  }
  function close() {
    setOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");
    setMismatch(false);
    change.reset();
  }
  return (
    <SettingsRow
      label={<Trans>Password</Trans>}
      control={
        open ? null : (
          <>
            {saved ? <SuccessPop label={t`Password updated`} /> : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setSaved(false);
                setOpen(true);
              }}
            >
              <Trans>Change password</Trans>
            </Button>
          </>
        )
      }
    >
      {open ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            changePassword();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !pending) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <div className="grid gap-3">
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={email ?? ""}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
            <SettingsPasswordInput
              label={t`Current password`}
              autoComplete="current-password"
              autoFocus
              value={currentPassword}
              onChange={setCurrentPassword}
            />
            <SettingsPasswordInput
              label={t`New password`}
              autoComplete="new-password"
              value={newPassword}
              onChange={setNewPassword}
            />
            <SettingsPasswordInput
              label={t`Confirm password`}
              autoComplete="new-password"
              value={confirmation}
              onChange={setConfirmation}
            />
          </div>
          {error ? (
            <p role="alert" className="mt-3 text-body-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-4 flex items-center gap-3">
            <Button type="submit" disabled={pending || !currentPassword || !newPassword}>
              {pending ? <Trans>Changing…</Trans> : <Trans>Save</Trans>}
            </Button>
            <Button type="button" variant="ghost" disabled={pending} onClick={close}>
              <Trans>Cancel</Trans>
            </Button>
          </div>
        </form>
      ) : null}
    </SettingsRow>
  );
}

function SettingsPasswordInput({
  label,
  autoComplete,
  autoFocus,
  value,
  onChange,
}: {
  label: string;
  autoComplete: "current-password" | "new-password";
  autoFocus?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="password"
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        minLength={autoComplete === "new-password" ? MIN_PASSWORD_LENGTH : undefined}
        maxLength={MAX_PASSWORD_LENGTH}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function AppearancePicker({
  value,
  onChange,
}: {
  value: AppearancePreference;
  onChange: (next: AppearancePreference) => void;
}) {
  const { t } = useLingui();
  const options: {
    value: AppearancePreference;
    label: string;
  }[] = [
    { value: "system", label: t`System` },
    { value: "light", label: t`Light` },
    { value: "dark", label: t`Dark` },
  ];
  return (
    <ToggleGroup
      aria-label={t`Appearance`}
      data-testid="ui-appearance-select"
      value={[value]}
      onValueChange={([next]) => {
        if (next) onChange(next as AppearancePreference);
      }}
      spacing={1}
      variant="segmented"
      className="grid min-w-0 grid-cols-3"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          data-testid={`ui-appearance-${option.value}`}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function UiLocalePicker({
  value,
  onChange,
}: {
  value: UiLocale;
  onChange: (locale: UiLocale) => void;
}) {
  const { t } = useLingui();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const selectedIndex = Math.max(0, UI_LOCALES.indexOf(value));
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(selectedIndex);
  useEffect(() => {
    setHighlightedIndex(selectedIndex);
    setOpen(false);
  }, [selectedIndex, value]);
  useEffect(() => {
    if (!open) return;
    optionRefs.current[highlightedIndex]?.focus();
  }, [highlightedIndex, open]);
  useEventListener(open ? document : null, "pointerdown", (event) => {
    if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
  });
  function choose(index: number) {
    const next = UI_LOCALES[index];
    if (!next) return;
    onChange(next);
    setOpen(false);
    triggerRef.current?.focus();
  }
  function moveHighlight(index: number) {
    setHighlightedIndex((index + UI_LOCALES.length) % UI_LOCALES.length);
  }
  function onTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setHighlightedIndex(UI_LOCALES.length - 1);
    }
  }
  function onOptionKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlight(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlight(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setHighlightedIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setHighlightedIndex(UI_LOCALES.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(index);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
  }
  return (
    <div ref={rootRef} className="relative w-56 max-w-full">
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        data-testid="ui-locale-select"
        aria-label={t`Language`}
        aria-controls={listboxId}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex h-9 w-full items-center justify-between rounded-lg border border-input bg-transparent px-3 text-start text-body text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50"
        onClick={() => setOpen((current) => !current)}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="min-w-0 truncate">{UI_LOCALE_LABELS[value]}</span>
        <span className="ml-3 shrink-0 text-muted-foreground" aria-hidden="true">
          <ChevronDown size={16} strokeWidth={1.8} />
        </span>
      </button>
      {open ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={t`Language`}
          className="rk-scroll absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
        >
          {UI_LOCALES.map((code, index) => (
            <button
              key={code}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="option"
              aria-selected={code === value}
              tabIndex={index === highlightedIndex ? 0 : -1}
              className={`w-full rounded-md px-2 py-1.5 text-start text-body outline-none hover:bg-accent focus-visible:bg-accent ${code === value ? "bg-accent" : ""}`}
              onClick={() => choose(index)}
              onKeyDown={(event) => onOptionKeyDown(event, index)}
            >
              {UI_LOCALE_LABELS[code]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
