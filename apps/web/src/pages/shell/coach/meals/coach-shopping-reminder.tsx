import { useLingui } from "@lingui/react/macro";
import type { RpcOutput } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";

type Schedule = RpcOutput<"coach/nutrition/shoppingReminder">;

export function ShoppingReminder({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data, error } = useQuery(
    queries.coach.nutrition.shoppingReminder.queryOptions({ input: { botId } }),
  );
  if (error) return <p role="alert">{t`Shopping reminder unavailable`}</p>;
  return data ? <ScheduleEditor key={JSON.stringify(data)} botId={botId} schedule={data} /> : null;
}
function ScheduleEditor({ botId, schedule }: { botId: string; schedule: Schedule }) {
  const { t, i18n } = useLingui();
  const id = useId();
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
  const queries = useSpaceQueries();
  const save = useSave({
    save: (active: boolean, rpc) =>
      rpc.coach.nutrition.saveShoppingReminder({ botId, weekday, time, active }),
    stale: [queries.coach.nutrition.shoppingReminder.key(), queries.routines.list.key()],
  });
  return (
    <details className="mt-2 border-t border-border pt-3 text-body-sm">
      <summary className="cursor-pointer">
        {t`Shopping reminder`} <span className="ms-2 text-muted-foreground">{status}</span>
      </summary>
      {!schedule.custom ? (
        <FieldGroup className="mt-3">
          <Field>
            <FieldLabel htmlFor={id}>{t`Reminder day`}</FieldLabel>
            <OptionSelect
              id={id}
              value={String(weekday)}
              options={days.map((label, index) => ({ label, value: String(index) }))}
              onValueChange={(value) => setWeekday(Number(value))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={id + "-time"}>
              {t`Time`} <span className="text-muted-foreground">{schedule.timezone}</span>
            </FieldLabel>
            <Input
              id={id + "-time"}
              type="time"
              value={time}
              onChange={(e) => setTime(e.currentTarget.value)}
            />
          </Field>
          <p className="text-muted-foreground">{t`Only for items left to buy.`}</p>
          <Button
            type="button"
            variant="brand"
            disabled={save.pending || !time}
            onClick={() => save.run(true)}
          >
            {saveText}
          </Button>
        </FieldGroup>
      ) : null}
      {schedule.active ? (
        <Button
          type="button"
          variant="ghost"
          disabled={save.pending}
          onClick={() => save.run(false)}
        >{t`Turn off reminder`}</Button>
      ) : null}
      {save.error ? <p role="alert">{save.error.message}</p> : null}
    </details>
  );
}
