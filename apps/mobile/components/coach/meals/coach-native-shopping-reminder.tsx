import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { useState } from "react";
import { refreshCoachReads } from "../../../lib/api/roster-signals";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { NativeActionButton } from "../../native/native-action-button";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
import { MenuPicker } from "../../ui/menu-picker";
import { CoachTimeRow } from "../coach-reminders";

type Schedule = RpcOutput<"coach/nutrition/shoppingReminder">;

export function ShoppingReminder({ botId }: { botId: string }) {
  const { t } = useLingui();
  const { data, error } = useScreenQuery(rpcQuery("coach/nutrition/shoppingReminder", { botId }));
  if (error)
    return (
      <SettingsGroup>
        <SettingsRow title={t`Shopping reminder unavailable`} />
      </SettingsGroup>
    );
  return data ? <ScheduleEditor key={JSON.stringify(data)} botId={botId} schedule={data} /> : null;
}
function ScheduleEditor({ botId, schedule }: { botId: string; schedule: Schedule }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const [weekday, setWeekday] = useState(schedule.weekday);
  const [time, setTime] = useState(schedule.time);
  const formatter = new Intl.DateTimeFormat(i18n.locale || undefined, {
    weekday: "long",
    timeZone: "UTC",
  });
  const days = Array.from({ length: 7 }, (_, day) =>
    formatter.format(new Date(Date.UTC(2024, 0, 7 + day))),
  );
  const status = schedule.custom
    ? t`Custom schedule in Routines`
    : schedule.active
      ? t`${days[schedule.weekday]} at ${schedule.time}`
      : t`Off`;
  const saveText = schedule.active ? t`Save changes` : t`Set reminder`;
  const save = useSave({
    save: (active: boolean, send) =>
      send("coach/nutrition/saveShoppingReminder", { botId, weekday, time, active }),
    onSaved: () => {
      refreshCoachReads();
      setOpen(false);
    },
  });
  return (
    <>
      <SettingsGroup
        footer={
          open && !schedule.custom ? t`Only for items left to buy. ${schedule.timezone}` : undefined
        }
      >
        <SettingsRow
          title={t`Shopping reminder`}
          value={status}
          onPress={() => setOpen(!open)}
          chevron={open ? undefined : "right"}
        />
        {open && !schedule.custom ? (
          <>
            <MenuPicker
              label={t`Reminder day`}
              value={String(weekday)}
              disabled={save.pending}
              choices={days.map((label, id) => ({ key: String(id), label }))}
              onChange={(id) => setWeekday(Number(id))}
            />
            <CoachTimeRow title={t`Time`} value={time} onChange={setTime} />
          </>
        ) : null}
        {save.error ? <SettingsRow title={save.error.message} /> : null}
      </SettingsGroup>
      {open && !schedule.custom ? (
        <NativeActionButton
          label={saveText}
          tone="brand"
          busy={save.pending && save.input === true}
          disabled={save.pending || !time}
          onPress={() => save.run(true)}
        />
      ) : null}
      {open && schedule.active ? (
        <SettingsGroup>
          <SettingsRow
            title={t`Turn off reminder`}
            disabled={save.pending}
            onPress={() => save.run(false)}
          />
        </SettingsGroup>
      ) : null}
    </>
  );
}
