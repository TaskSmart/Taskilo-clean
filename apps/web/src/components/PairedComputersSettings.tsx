import { Trans, useLingui } from "@lingui/react/macro";
import type { DesktopDeviceAccessState } from "@rakazo/contracts";
import { USER_DEVICE_ACCOUNT_HEADER, USER_DEVICE_OWNER_SESSION_HEADER } from "@rakazo/contracts";
import { UserDevicesController } from "@rakazo/core";
import { Button, Label, Switch } from "@rakazo/ui-web";
import type { RefObject } from "react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { authClient } from "../lib/auth/auth";
import { desktopBridge } from "../lib/platform/desktop";
import { useSave } from "../lib/query/query";
import { useEventListener } from "../lib/use-event-listener";

export function PairedComputersSettings() {
  const session = authClient.useSession();
  const owner = session.data
    ? JSON.stringify([session.data.user.id, session.data.session.id])
    : null;
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  return owner && session.data ? (
    <AccountComputers
      key={owner}
      owner={owner}
      currentOwner={currentOwner}
      userId={session.data.user.id}
      sessionId={session.data.session.id}
    />
  ) : null;
}
function AccountComputers({
  owner,
  currentOwner,
  userId,
  sessionId,
}: {
  owner: string;
  currentOwner: RefObject<string | null>;
  userId: string;
  sessionId: string;
}) {
  const [controller, setController] = useState<UserDevicesController | null>(null);
  const [device, setDevice] = useState<DesktopDeviceAccessState | null>(null);

  const [nativeError, setNativeError] = useState(false);
  const nativeVersion = useRef(0);
  const nativeBusy = useRef(false);
  const toggleId = useId();
  const refreshOnFocus = useRef<(() => void) | null>(null);
  useEventListener(window, "focus", () => refreshOnFocus.current?.());
  useEffect(() => {
    let active = true;
    const origin = window.location.origin;
    const local = deviceAccess();
    const next = new UserDevicesController({
      current: () => active && currentOwner.current === owner && window.location.origin === origin,
      request: (path, init) =>
        fetch(new URL(path, origin), {
          ...init,
          credentials: "include",
          headers: {
            accept: "application/json",
            [USER_DEVICE_ACCOUNT_HEADER]: userId,
            [USER_DEVICE_OWNER_SESSION_HEADER]: sessionId,
          },
        }),
      onRemoved: async (id) => {
        if (!local || !next.current()) return;
        const seen = ++nativeVersion.current;
        let result = await local.state();
        if (!next.current()) return;
        if (result.deviceId === id) result = await local.setAllowed(false);
        if (next.current() && seen === nativeVersion.current) setDevice(result);
      },
    });
    setController(next);
    void next.load();
    const refreshLocal = () => {
      if (!local || nativeBusy.current) return;
      const seen = ++nativeVersion.current;
      void local
        .state()
        .then((result) => {
          if (next.current() && seen === nativeVersion.current) setDevice(result);
        })
        .catch(() => {
          if (next.current() && seen === nativeVersion.current) setNativeError(true);
        });
    };
    refreshLocal();
    refreshOnFocus.current = () => {
      if (!next.getSnapshot().reload) void next.load();
      refreshLocal();
    };
    return () => {
      active = false;
      next.dispose();
      refreshOnFocus.current = null;
    };
  }, [owner, currentOwner, userId, sessionId]);
  const { pending: nativePending, run: toggle } = useSave({
    save: async (allowed: boolean) => {
      const local = deviceAccess();
      const scoped = controller;
      if (!local || !scoped?.current()) return;
      const seen = ++nativeVersion.current;
      nativeBusy.current = true;
      setNativeError(false);
      try {
        const result = await local.setAllowed(allowed);
        if (!scoped.current() || seen !== nativeVersion.current) return;
        setDevice(result);
        if (allowed && !result.allowed && result.message !== null) setNativeError(true);
        await scoped.load();
      } catch (cause) {
        if (scoped.current() && seen === nativeVersion.current) setNativeError(true);
        throw cause;
      } finally {
        nativeBusy.current = false;
      }
    },
  });
  return (
    <section
      className="rounded-xl border border-border px-4 py-4"
      data-testid="paired-computers-settings"
    >
      <h3 className="text-body-lg font-medium text-foreground">
        <Trans>Your computers</Trans>
      </h3>
      {device?.available ? (
        <div className="mt-3 flex items-center justify-between gap-3">
          <Label htmlFor={toggleId}>
            <Trans>Use this Mac</Trans>
          </Label>
          <Switch
            id={toggleId}
            checked={device.allowed}
            disabled={nativePending}
            onCheckedChange={(value) => void toggle(value)}
          />
        </div>
      ) : null}
      {nativeError ? (
        <p role="alert" className="mt-2 text-body text-destructive">
          <Trans>Could not enable computer access</Trans>
        </p>
      ) : null}
      {controller ? <ComputerList controller={controller} /> : null}
    </section>
  );
}
function ComputerList({ controller }: { controller: UserDevicesController }) {
  const { t } = useLingui();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const [removing, setRemoving] = useState<string | null>(null);
  const disabled = state.pending || state.reload || !state.loaded;
  return (
    <>
      {state.error ? (
        <p role="alert" className="mt-2 text-body text-destructive">
          {state.error === "remove_failed"
            ? t`Could not remove computer`
            : t`Could not load computers`}
        </p>
      ) : null}
      <Button
        className="mt-3"
        variant="ghost"
        disabled={state.pending}
        onClick={() => {
          setRemoving(null);
          void controller.load();
        }}
      >
        <Trans>Reload</Trans>
      </Button>
      {state.loaded && !state.devices.length ? (
        <p className="mt-3 text-body text-muted-foreground">
          <Trans>No paired computers</Trans>
        </p>
      ) : null}
      <ul className="mt-3 divide-y divide-border" aria-busy={state.pending}>
        {state.devices.map((device) => (
          <li key={device.deviceId} className="flex flex-wrap items-center gap-3 py-2">
            <span className="min-w-0 flex-1 break-words text-body text-foreground">
              {device.name}
            </span>
            <span className="text-label text-muted-foreground">
              {device.connected ? t`Connected` : t`Offline`}
            </span>
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => setRemoving(device.deviceId)}
            >
              <Trans>Remove</Trans>
            </Button>
            {removing === device.deviceId ? (
              <div className="w-full rounded-lg border border-border p-3">
                <p className="text-body text-foreground">
                  <Trans>Remove computer?</Trans>
                </p>
                <p className="mt-1 text-body text-muted-foreground">
                  <Trans>This computer will lose access.</Trans>
                </p>
                <Button
                  className="mt-2"
                  variant="destructive"
                  disabled={disabled}
                  onClick={() => {
                    setRemoving(null);
                    void controller.remove(device.deviceId);
                  }}
                >
                  <Trans>Remove</Trans>
                </Button>
                <Button
                  className="mt-2"
                  variant="ghost"
                  disabled={state.pending}
                  onClick={() => setRemoving(null)}
                >
                  <Trans>Cancel</Trans>
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

function deviceAccess() {
  const bridge = desktopBridge();
  if (bridge?.deviceAccess) return bridge.deviceAccess;
  const device = bridge?.device;
  if (!device) return undefined;
  const read = (result: Awaited<ReturnType<typeof device.state>>): DesktopDeviceAccessState => ({
    available: result !== null,
    deviceId: result?.deviceId ?? null,
    allowed: result?.allowed ?? false,
    message: result ? null : "unsupported",
  });
  return {
    state: async () => read(await device.state()),
    setAllowed: async (allowed: boolean) => read(await device.setAllowed(allowed)),
  };
}
