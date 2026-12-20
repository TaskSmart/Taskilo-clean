import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { localOnly, remotePushAvailable, setLocalOnly } from "../../lib/notifications/delivery";
import {
  registerPushToken,
  resetCallRegistration,
  stopRemoteAlerts,
} from "../../lib/notifications/push";
import { syncWorkActivityDelivery } from "../../lib/notifications/work-activity";
import { useSave } from "../../lib/query/query";
import { SettingsRow, SettingsSwitch } from "./settings-group";

export function NotificationDelivery() {
  const { t } = useLingui();
  const [only, setOnly] = useState(localOnly);
  const available = remotePushAvailable();
  const save = useSave({
    save: async (local: boolean, send) => {
      await setLocalOnly(local);
      resetCallRegistration();
      const stop = () =>
        Promise.all([
          syncWorkActivityDelivery(),
          stopRemoteAlerts(() => send("notifications/unregisterPush", undefined)),
        ]);
      if (local) {
        await stop();
        return;
      }
      try {
        if (!(await registerPushToken())) throw new Error("Registration unavailable");
        await syncWorkActivityDelivery();
      } catch (error) {
        await setLocalOnly(true);
        await stop();
        throw error;
      }
    },
    onSaved: () => setOnly(localOnly()),
    onFailed: () => setOnly(localOnly()),
  });
  const enabled = save.pending ? save.input : only;
  return (
    <>
      <SettingsSwitch
        label={t`Local only`}
        value={enabled || !available}
        disabled={!available || save.pending}
        detail={
          !available
            ? t`Remote alerts are unavailable in this build.`
            : enabled
              ? t`On-device reminders and direct updates only.`
              : t`Remote services can deliver alerts while the app is closed.`
        }
        onChange={(local) => save.run(local)}
      />
      {save.error ? (
        <SettingsRow
          title={t`Retry notification setup`}
          detail={
            save.input
              ? t`Remote alerts may still arrive until the server confirms.`
              : t`Check permissions and your connection.`
          }
          onPress={() => save.run(save.input ?? only)}
        />
      ) : null}
    </>
  );
}
