import type { ComputerStatus } from "@rakazo/contracts";
import { createQueuedSave } from "@rakazo/core";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import type { MobileBot } from "./api/api";
import { captureApiRequestContext, loadSessionToken, rpc } from "./api/api";
import { errorText } from "./api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "./api-request-owner";
import { useI18n } from "./i18n/i18n";
import {
  dismissThreadNotifications,
  resumeLiveNotifications,
} from "./notifications/live-notifications";

type Profile = {
  key: string;
  bot: MobileBot | null;
  computer: ComputerStatus | null;
  activeRoutines?: number;
  error: string | null;
  loading: boolean;
};
const empty = (key: string): Profile => ({
  key,
  bot: null,
  computer: null,
  error: null,
  loading: true,
});

/** Profile reads and queued notification writes belong to one endpoint/login/Space and bot. */
export function useBotProfile(botId: string) {
  const { t } = useI18n();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const key = JSON.stringify([owner, botId]);
  const activeKey = useRef(key);
  activeKey.current = key;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [profile, setProfile] = useState<Profile>(() => empty(key));
  const generation = useRef(0);
  const countersRef = useRef({ key, revision: 0, pending: 0 });
  if (countersRef.current.key !== key) countersRef.current = { key, revision: 0, pending: 0 };
  const counters = countersRef.current;
  const queue = useRef<{ key: string; value: ReturnType<typeof createQueuedSave<boolean>> } | null>(
    null,
  );
  if (queue.current?.key !== key) queue.current = null;
  const dailyQueue = useRef<{
    key: string;
    value: ReturnType<typeof createQueuedSave<boolean>>;
  } | null>(null);
  if (dailyQueue.current?.key !== key) dailyQueue.current = null;
  const isCurrent = () =>
    mounted.current && activeKey.current === key && mobileRequestOwner() === owner;
  const reload = useCallback(() => {
    let active = true;
    const requestGeneration = ++generation.current;
    const revision = counters.revision;
    const current = () => active && isCurrent() && requestGeneration === generation.current;
    setProfile((shown) => (shown.key === key ? { ...shown, error: null } : empty(key)));
    if (!botId) {
      setProfile({ ...empty(key), loading: false, error: t("Could not load bot") });
      return () => {
        active = false;
      };
    }
    void captureApiRequestContext()
      .then((requestContext) => {
        if (!current()) return;
        const options = { requestContext, skipSpaceAuthRecovery: true };
        void rpc<MobileBot>("bots/get", { botId }, options)
          .then((next) => {
            if (!current()) return;
            const overlapped = counters.pending > 0 || revision !== counters.revision;
            if (!overlapped) {
              queue.current?.value.reset(next.notifyOnFinish);
              dailyQueue.current?.value.reset(next.dailyCheckIns ?? false);
            }
            setProfile((shown) => ({
              ...(shown.key === key ? shown : empty(key)),
              bot:
                overlapped && shown.key === key && shown.bot
                  ? {
                      ...next,
                      notifyOnFinish: shown.bot.notifyOnFinish,
                      dailyCheckIns: shown.bot.dailyCheckIns,
                    }
                  : next,
              loading: false,
              error: null,
            }));
          })
          .catch((cause) => {
            if (current())
              setProfile((shown) => ({
                ...(shown.key === key ? shown : empty(key)),
                loading: false,
                error: errorText(cause, t("Could not load bot")),
              }));
          });
        void rpc<ComputerStatus>("computer/status", { botId }, options)
          .then((computer) => {
            if (current())
              setProfile((shown) => ({ ...(shown.key === key ? shown : empty(key)), computer }));
          })
          .catch(() => {
            if (current())
              setProfile((shown) => ({
                ...(shown.key === key ? shown : empty(key)),
                computer: null,
              }));
          });
        void rpc<{ active: boolean }[]>("routines/list", { botId }, options)
          .then((routines) => {
            if (current())
              setProfile((shown) => ({
                ...(shown.key === key ? shown : empty(key)),
                activeRoutines: routines.filter((row) => row.active).length,
              }));
          })
          .catch(() => {
            if (current())
              setProfile((shown) => ({
                ...(shown.key === key ? shown : empty(key)),
                activeRoutines: undefined,
              }));
          });
      })
      .catch((cause) => {
        if (current())
          setProfile({
            ...empty(key),
            loading: false,
            error: errorText(cause, t("Could not load bot")),
          });
      });
    return () => {
      active = false;
    };
  }, [key, botId, t]);
  useFocusEffect(reload);
  const shown = profile.key === key ? profile : empty(key);
  function setNotifyOnFinish(notify: boolean) {
    if (!shown.bot || !isCurrent()) return;
    const bot = shown.bot;
    if (!queue.current)
      queue.current = {
        key,
        value: createQueuedSave(bot.notifyOnFinish, {
          onChange: (notifyOnFinish) => {
            if (isCurrent())
              setProfile((current) =>
                current.key === key && current.bot
                  ? { ...current, bot: { ...current.bot, notifyOnFinish } }
                  : current,
              );
          },
          onSavingChange: (saving) => {
            counters.pending += saving ? 1 : -1;
            counters.revision++;
          },
          save: async (notifyOnFinish) => {
            const requestContext = await captureApiRequestContext();
            if (!isCurrent()) throw new Error("Profile context changed");
            await rpc(
              "bots/update",
              { botId, notifyOnFinish },
              { requestContext, skipSpaceAuthRecovery: true },
            );
            if (!isCurrent()) return;
            // Device reconciliation is best-effort after the persisted preference succeeds.
            try {
              const token = await loadSessionToken();
              if (!isCurrent()) return;
              await resumeLiveNotifications(
                requestContext.apiBase,
                token,
                requestContext.headers["x-rakazo-space-id"] ?? "",
              );
              if (!notifyOnFinish && isCurrent())
                await dismissThreadNotifications({ threadId: bot.threadId });
            } catch {
              /* The next notification sync can reconcile device state. */
            }
          },
          onError: (cause) => {
            if (isCurrent())
              Alert.alert(t("Could not update notifications"), errorText(cause, t("Try again.")));
          },
        }),
      };
    queue.current.value.update(notify);
  }
  function setDailyCheckIns(enabled: boolean) {
    if (!shown.bot || !isCurrent()) return;
    if (!dailyQueue.current)
      dailyQueue.current = {
        key,
        value: createQueuedSave(shown.bot.dailyCheckIns ?? false, {
          onChange: (dailyCheckIns) => {
            if (isCurrent())
              setProfile((current) =>
                current.key === key && current.bot
                  ? { ...current, bot: { ...current.bot, dailyCheckIns } }
                  : current,
              );
          },
          onSavingChange: (saving) => {
            counters.pending += saving ? 1 : -1;
            counters.revision++;
          },
          save: async (dailyCheckIns) => {
            const requestContext = await captureApiRequestContext();
            if (!isCurrent()) throw new Error("Profile context changed");
            await rpc(
              "bots/update",
              { botId, dailyCheckIns },
              { requestContext, skipSpaceAuthRecovery: true },
            );
          },
          onError: (cause) => {
            if (isCurrent())
              Alert.alert(t("Could not save bot"), errorText(cause, t("Try again.")));
          },
        }),
      };
    dailyQueue.current.value.update(enabled);
  }
  return { ...shown, setNotifyOnFinish, setDailyCheckIns, reload };
}
