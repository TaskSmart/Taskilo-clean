import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type {
  DesktopPhoneAccessConfig,
  DesktopPhoneAccessMode,
  DesktopPhoneAccessState,
  PairedPhoneSession,
} from "@rakazo/contracts";
import {
  buildPhonePairingUrl,
  normalizeHttpsOrigin,
  normalizePhoneProxyOrigin,
  PHONE_PAIRING_SUCCESS_MS,
} from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FieldError,
  Input,
  ToggleGroup,
  ToggleGroupItem,
  toast,
  useCopyText,
} from "@rakazo/ui-web";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  CircleCheck,
  Copy,
  QrCode as QrCodeIcon,
  Smartphone,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import {
  createPhonePairingCode,
  listPairedPhones,
  revokeAllPairedPhones,
  revokePairedPhone,
} from "../../lib/auth/phone-pairing";
import { desktopBridge } from "../../lib/platform/desktop";
import { useDesktopPhoneAccess } from "../../lib/platform/use-desktop-phone-access";
import { useQueryUserId, useSave } from "../../lib/query/query";
import { Notice } from "../Notice";
import { QrCode } from "../QrCode";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

function pairedPhonesQuery(userId: string | null, enabled: boolean, pairingId?: string) {
  return queryOptions({
    queryKey: [`user:${userId ?? ""}`, "pairedPhones", pairingId],
    refetchOnWindowFocus: "always",
    gcTime: 0,
    queryFn: (): Promise<PairedPhoneSession[]> => listPairedPhones(pairingId),
    enabled,
  });
}

export function PhonePairingSettings({ accountName }: { accountName: string }) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const userId = useQueryUserId();
  const bridge = desktopBridge()?.phoneAccess;
  const { phoneAccess: access, queryKey: accessKey, checkingAccess } = useDesktopPhoneAccess();

  const [showLanPrompt, setShowLanPrompt] = useState(false);
  const [showSetup, setShowSetup] = useState(false);
  const [selectedMode, setSelectedMode] = useState<DesktopPhoneAccessMode | null>(null);
  const [httpsDraft, setHttpsDraft] = useState<string | null>(null);
  const [httpsError, setHttpsError] = useState<string | null>(null);
  const [pairingDialog, setPairingDialog] = useState<{
    pairingId?: string;
    url: string;
    origin: string;
    isLan: boolean;
    expiresAt: number;
    lifetime: number;
  } | null>(null);
  const phonesQuery = pairedPhonesQuery(userId, access !== null, pairingDialog?.pairingId);
  const phonesRead = useQuery(phonesQuery);
  const owner = accountName.trim();
  const phones = (phonesRead.data ?? []).map((phone) => {
    const generic = /^(iPhone|iPad|Android|Phone)$/i.test(phone.deviceName);
    return generic && owner && owner !== phone.deviceName
      ? { ...phone, deviceName: t`${phone.deviceName} (${owner})` }
      : phone;
  });
  const connected = pairingDialog?.pairingId
    ? phones.find((phone) => phone.pairingId === pairingDialog.pairingId)
    : undefined;
  const [copiedLink, copyLink] = useCopyText();

  const effectiveMode: DesktopPhoneAccessMode = selectedMode ?? access?.mode ?? "off";
  const effectiveHttpsDraft = httpsDraft ?? access?.httpsOrigin ?? "";

  const createCode = useSave({
    save: async ({
      target,
      development = false,
    }: {
      target: DesktopPhoneAccessState;
      development?: boolean;
    }) => {
      const origin = target.reachableOrigin;
      if (!origin || target.mode === "off") throw new Error(t`Phone access is off`);
      if (
        development
          ? target.mode !== "lan" || origin !== target.lanOrigin
          : target.mode !== "https" || normalizeHttpsOrigin(origin) !== origin
      )
        throw new Error(t`Invalid pairing address`);
      const { code, expiresAt, pairingId } = await createPhonePairingCode();
      const expiry = Date.parse(expiresAt);
      const lifetime = expiry - Date.now();
      if (!Number.isFinite(lifetime) || lifetime <= 0) throw new Error(t`Pairing code expired`);
      const url = buildPhonePairingUrl(origin, code);
      if (!url) throw new Error(t`Could not create a pairing link`);
      return { pairingId, url, origin, isLan: target.mode === "lan", expiresAt: expiry, lifetime };
    },
    onSaved: (pairing) => setPairingDialog(pairing),
    onFailed: () => toast.error(t`Could not create a pairing code`),
  });

  const updateAccess = useSave({
    save: async ({ config }: { config: DesktopPhoneAccessConfig; pair?: boolean }) => {
      const updated = await bridge?.update(config);
      if (!updated || updated.mode !== config.mode)
        throw new Error(t`Could not update phone access`);
      if (config.mode === "off") await revokeAllPairedPhones();
      return updated;
    },
    stale: [accessKey, phonesQuery.queryKey],
    onSaved: (updated, { pair, config }) => {
      setSelectedMode(null);
      setHttpsDraft(null);
      setHttpsError(null);
      if (pair) {
        if (!updated.reachableOrigin) {
          toast.error(
            t`No local network IP was found. Connect this computer to Wi-Fi or Ethernet.`,
          );
          return;
        }
        setShowSetup(false);
        createCode.run({ target: updated, development: config.mode === "lan" });
      } else {
        toast.success(t`Saved`);
      }
    },
    onFailed: () => {
      setSelectedMode(null);
      toast.error(t`Could not update phone access`);
    },
  });

  const revokePhone = useSave({
    save: (sessionId: string) => revokePairedPhone(sessionId),
    stale: [phonesQuery.queryKey],
    onSaved: () => {
      toast.success(t`Phone disconnected`);
    },
    onFailed: () => toast.error(t`Could not disconnect phone`),
  });

  useTimeout(
    closePairingDialog,
    connected ? PHONE_PAIRING_SUCCESS_MS : (pairingDialog?.lifetime ?? null),
    pairingDialog,
  );

  if (!access) return null;

  const canPair = access.mode === "https" && Boolean(access.reachableOrigin);
  const local = bridge && access.localPort > 0;
  const busy = updateAccess.pending || createCode.pending || revokePhone.pending;

  function onModeSelect(next: DesktopPhoneAccessMode) {
    setHttpsError(null);
    if (next === "lan") {
      setShowLanPrompt(true);
      return;
    }
    if (next === "https") {
      setSelectedMode("https");
      return;
    }
    setSelectedMode(next);
    if (next !== access?.mode) {
      updateAccess.run({ config: { mode: next } });
    }
  }

  function onSaveHttps() {
    const normalized = normalizePhoneProxyOrigin(effectiveHttpsDraft);
    if (!normalized) {
      setHttpsError(
        normalizeHttpsOrigin(effectiveHttpsDraft)
          ? t`Sign in to that server directly to pair a phone.`
          : t`Enter the HTTPS address that forwards to this computer.`,
      );
      return;
    }
    setHttpsError(null);
    updateAccess.run({ config: { mode: "https", origin: normalized }, pair: true });
  }

  function onCopyLink() {
    if (!pairingDialog) return;
    if (Date.now() >= pairingDialog.expiresAt) {
      closePairingDialog();
      return;
    }
    void copyLink(pairingDialog.url);
  }

  function closePairingDialog() {
    setPairingDialog(null);
    void queryClient.invalidateQueries({ queryKey: phonesQuery.queryKey });
  }

  return (
    <>
      <SettingsGroup data-testid="phone-pairing-settings">
        <SettingsRow
          label={t`Pair by QR code`}
          control={
            <Button
              size="default"
              disabled={busy}
              onClick={() => {
                if (canPair) createCode.run({ target: access });
                else {
                  setShowSetup(true);
                  onModeSelect("https");
                  if (!local) void queryClient.invalidateQueries({ queryKey: accessKey });
                }
              }}
            >
              <QrCodeIcon data-icon="inline-start" />
              {createCode.pending || (updateAccess.pending && updateAccess.input?.pair)
                ? t`Creating code…`
                : !local && showSetup && !canPair
                  ? checkingAccess
                    ? t`Checking…`
                    : t`Check again`
                  : t`Connect a phone`}
            </Button>
          }
        >
          {!local && showSetup && !canPair ? (
            <p className="text-body-sm text-muted-foreground">
              {t`Your phone can’t reach this browser’s local address. Open this server over HTTPS, or set up HTTPS in the desktop app under Mobile Connect.`}
            </p>
          ) : null}
          {local ? (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={showSetup}
              onClick={() => setShowSetup(!showSetup)}
            >
              {t`Connection settings`}
              <ChevronDown className={showSetup ? "rotate-180" : ""} />
            </Button>
          ) : null}
        </SettingsRow>
        {local && showSetup ? (
          <SettingsRow
            label={t`Phone access`}
            control={
              <ToggleGroup
                variant="segmented"
                size="sm"
                spacing={1}
                className="grid grid-cols-3"
                aria-label={t`Phone access mode`}
                value={[effectiveMode]}
                onValueChange={(values) => {
                  const next = values[0] as DesktopPhoneAccessMode | undefined;
                  if (next) onModeSelect(next);
                }}
              >
                <ToggleGroupItem value="off" disabled={busy}>
                  {t`Off`}
                </ToggleGroupItem>
                <ToggleGroupItem value="https" disabled={busy}>
                  {t`HTTPS`}
                </ToggleGroupItem>
                <ToggleGroupItem value="lan" disabled={busy}>
                  {t`Dev HTTP`}
                </ToggleGroupItem>
              </ToggleGroup>
            }
          >
            <p className="mt-1 text-body-sm text-muted-foreground">
              {effectiveMode === "https"
                ? t`Use a trusted HTTPS address that forwards to 127.0.0.1:${access.localPort}. Your phone must be able to reach it.`
                : effectiveMode === "off"
                  ? t`Phone access is off. Choose HTTPS to connect a phone.`
                  : t`Unencrypted access is on. Only development builds can connect. Turning access off disconnects all phones.`}
            </p>
            {access.mode === "lan" && effectiveMode === "https" ? (
              <Notice tone="warning">{t`HTTP access stays on until you save HTTPS or turn access off.`}</Notice>
            ) : null}
            {effectiveMode === "https" ? (
              <div className="mt-3 space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    size="default"
                    type="url"
                    aria-label={t`HTTPS server address`}
                    placeholder="https://mac.tail1234.ts.net"
                    value={effectiveHttpsDraft}
                    disabled={busy}
                    onChange={(event) => {
                      setHttpsDraft(event.target.value);
                      setHttpsError(null);
                    }}
                  />
                  <Button variant="secondary" size="default" disabled={busy} onClick={onSaveHttps}>
                    {t`Save and show QR code`}
                  </Button>
                </div>
                {httpsError ? <FieldError>{httpsError}</FieldError> : null}
              </div>
            ) : null}
          </SettingsRow>
        ) : null}

        {access.mode === "lan" && !access.reachableOrigin ? (
          <div className="px-4 py-3">
            <Notice tone="warning">
              {access.lanOrigin ? (
                <div className="flex items-center justify-between gap-3">
                  <span>
                    {t`Your computer joined a local network. Restart the local server to allow phones.`}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => setShowLanPrompt(true)}
                  >
                    {t`Restart server`}
                  </Button>
                </div>
              ) : (
                t`No local network IP was found. Connect this computer to Wi-Fi or Ethernet.`
              )}
            </Notice>
          </div>
        ) : null}
      </SettingsGroup>

      {phonesRead.isError || phones.length > 0 ? (
        <div className="mt-6">
          <SettingsGroup title={t`Linked phones`}>
            {phonesRead.isError ? (
              <div className="px-4 py-3">
                <Notice tone="warning">
                  <div className="flex items-center justify-between gap-3">
                    <span>{t`Could not load paired phones.`}</span>
                    <Button variant="secondary" size="sm" onClick={() => void phonesRead.refetch()}>
                      {t`Retry`}
                    </Button>
                  </div>
                </Notice>
              </div>
            ) : null}

            {phones.map((phone) => (
              <SettingsRow
                key={phone.sessionId}
                label={
                  <span className="inline-flex items-center gap-2">
                    <Smartphone className="size-4 text-muted-foreground" />
                    <span className="min-w-0">
                      <bdi className="block wrap-anywhere">{phone.deviceName}</bdi>
                      <span className="block text-body-sm text-muted-foreground">
                        {t`Linked ${new Date(phone.createdAt).toLocaleString(i18n.locale, { dateStyle: "medium", timeStyle: "short" })}`}
                      </span>
                    </span>
                  </span>
                }
                control={
                  <Button
                    variant="destructive-secondary"
                    size="icon"
                    aria-label={t`Disconnect ${phone.deviceName}`}
                    disabled={busy}
                    onClick={() => revokePhone.run(phone.sessionId)}
                  >
                    <Unplug />
                  </Button>
                }
              />
            ))}
          </SettingsGroup>
        </div>
      ) : null}

      <Dialog open={showLanPrompt} onOpenChange={setShowLanPrompt}>
        <DialogContent>
          <DialogTitle>{t`Development builds only`}</DialogTitle>
          <DialogDescription>
            {access.lanOrigin
              ? t`Standard apps require HTTPS. This test shares the server over unencrypted HTTP until you turn access off. Only use it on trusted Wi-Fi.`
              : t`Connect this computer to Wi-Fi or Ethernet, then try again. You can also use an HTTPS address.`}
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => {
                setShowLanPrompt(false);
                setShowSetup(true);
                onModeSelect("https");
              }}
            >
              {t`Use HTTPS`}
            </Button>
            {access.lanOrigin ? (
              <Button
                disabled={busy}
                onClick={() => {
                  setShowLanPrompt(false);
                  if (access.mode === "lan" && access.reachableOrigin)
                    createCode.run({ target: access, development: true });
                  else updateAccess.run({ config: { mode: "lan" }, pair: true });
                }}
              >
                <QrCodeIcon data-icon="inline-start" />
                {t`Show test QR code`}
              </Button>
            ) : (
              <Button
                disabled={checkingAccess}
                onClick={() => void queryClient.invalidateQueries({ queryKey: accessKey })}
              >
                {checkingAccess ? t`Checking…` : t`Retry`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pairingDialog !== null}
        onOpenChange={(open) => {
          if (!open) closePairingDialog();
        }}
      >
        <DialogContent className="max-w-sm">
          {connected ? (
            <div role="status" className="flex flex-col items-center gap-2 py-4 text-center">
              <CircleCheck aria-hidden="true" className="size-12 text-success" />
              <DialogTitle>{t`Connection established`}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                <bdi>{connected.deviceName}</bdi>
              </DialogDescription>
            </div>
          ) : (
            <>
              <DialogTitle>{t`Connect a phone`}</DialogTitle>
              <DialogDescription>
                {pairingDialog?.isLan
                  ? t`Development builds only. On trusted Wi-Fi, choose Pair with computer → Scan QR code. Standard apps require HTTPS.`
                  : t`On your phone, open Taskilo, choose Pair with computer → Scan QR code and confirm.`}
              </DialogDescription>
              {pairingDialog ? (
                <>
                  <div className="flex flex-col items-center gap-4 pt-2">
                    <QrCode value={pairingDialog.url} label={t`Phone pairing QR code`} size={220} />
                    <p className="w-full truncate text-center font-mono text-body-sm text-muted-foreground">
                      {pairingDialog.origin}
                    </p>
                    <p className="text-center text-body-sm text-muted-foreground">
                      {t`Use once within 5 minutes. Keep this code private.`}
                    </p>
                  </div>
                  <DialogFooter>
                    <Button variant="secondary" size="default" onClick={onCopyLink}>
                      <Copy data-icon="inline-start" />
                      {copiedLink ? t`Copied` : t`Copy link`}
                    </Button>
                    <Button variant="default" size="default" onClick={closePairingDialog}>
                      {t`Done`}
                    </Button>
                  </DialogFooter>
                </>
              ) : null}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
