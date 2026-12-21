import { localTimezone, sameTimeZone, timezoneOptions } from "@rakazo/contracts";
import { useEffect, useRef, useState } from "react";
import type { MobileMe } from "../lib/api/api";
import { beginMobileAuthentication } from "../lib/api/api";
import { useI18n } from "../lib/i18n/i18n";
import { useSave } from "../lib/query/query";
import { ACCOUNT_SETTINGS } from "../lib/query/settings-target";
import { SettingsGroup, SettingsRow } from "./settings/settings-group";
import { MenuPicker } from "./ui/menu-picker";

export function TimezoneSettings({
  me,
  onChange,
}: {
  me: MobileMe | null;
  onChange: (me: MobileMe) => void;
}) {
  const { t } = useI18n();
  const [flow] = useState(beginMobileAuthentication);
  const adopted = useRef<string | null>(null);
  const device = localTimezone();
  const latest = useRef(me);
  latest.current = me;
  const manuallyChanged = useRef(false);
  const update = useSave({
    target: ACCOUNT_SETTINGS,
    save: (timezone: string, send) => {
      flow.requireCurrent();
      return send("preferences/update", { timezone });
    },
    onSaved: (next) => {
      if (next.userId === latest.current?.userId) {
        manuallyChanged.current = true;
        onChange(next);
      }
    },
  });
  const adopt = useSave({
    target: ACCOUNT_SETTINGS,
    save: (_, send) => {
      flow.requireCurrent();
      return send("preferences/adoptTimezone", { timezone: device });
    },
    onSaved: (next) => {
      if (
        !manuallyChanged.current &&
        latest.current?.timezone === null &&
        next.userId === latest.current.userId
      )
        onChange(next);
    },
  });
  useEffect(() => {
    if (!me || me.timezone !== null || adopted.current === me.userId) return;
    adopted.current = me.userId;
    adopt.run();
  }, [me?.userId, me?.timezone, device, adopt.run]);
  if (!me || me.timezone === undefined) return null;
  const selected = me.timezone ?? device;
  const { pending, error } = update;
  function save(timezone: string) {
    if (timezone !== me?.timezone) update.run(timezone);
  }
  return (
    <SettingsGroup footer={error ? t("Couldn't update your timezone") : undefined}>
      <MenuPicker
        label={t("Timezone")}
        value={selected}
        choices={timezoneOptions(selected).map((zone) => ({ key: zone, label: zone }))}
        onChange={(zone) => {
          if (!pending) void save(zone);
        }}
      />
      {!sameTimeZone(selected, device) ? (
        <SettingsRow
          title={t("Use device timezone")}
          disabled={pending}
          accessibilityRole="button"
          onPress={() => void save(device)}
        />
      ) : null}
    </SettingsGroup>
  );
}
