import { useLingui } from "@lingui/react/macro";
import type { CoachReminderChoices, CoachReminderSettings, Routine } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Spinner, Switch } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { CoachTextField } from "./coach-fields";

export function CoachReminders({ botId, onDone }: { botId: string; onDone: () => void }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const result = useQuery(queries.coach.reminders.queryOptions({ input: { botId } }));
  const routines = useQuery(queries.routines.list.queryOptions({ input: { botId } }));
  const error = result.error ?? routines.error;
  return error ? (
    <Notice tone="error">{error.message}</Notice>
  ) : result.data && routines.data ? (
    <ReminderForm
      botId={botId}
      initial={result.data}
      checks={routines.data.filter((routine) => routine.builtIn)}
      onDone={onDone}
    />
  ) : (
    <Spinner aria-label={t`Loading…`} />
  );
}

/** A built-in check's switch: the same on and off as its routine in the bot's Routines. */
function CheckSwitch({ botId, routine }: { botId: string; routine: Routine }) {
  const queries = useSpaceQueries();
  const toggle = useSave({
    save: (active: boolean, rpc) => rpc.routines.update({ routineId: routine.id, active }),
    stale: [queries.routines.list.key({ input: { botId } })],
  });
  return (
    <>
      <ReminderSwitch
        label={routine.name}
        checked={toggle.pending ? !routine.active : routine.active}
        onChange={(on) => toggle.run(on)}
      />
      {toggle.error ? <Notice tone="error">{toggle.error.message}</Notice> : null}
    </>
  );
}

function ReminderForm({
  botId,
  initial,
  checks,
  onDone,
}: {
  botId: string;
  initial: CoachReminderSettings;
  checks: Routine[];
  onDone: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [draft, setDraft] = useState<CoachReminderChoices>(initial);
  const save = useSave({
    save: (settings: CoachReminderChoices, rpc) => rpc.coach.saveReminders({ botId, settings }),
    stale: [queries.coach.reminders.key({ input: { botId } })],
    onSaved: onDone,
  });
  const { followUp, quietHours, foodWindowStart } = draft;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.run(draft);
      }}
    >
      <FieldGroup>
        {checks.map((routine) => (
          <CheckSwitch key={routine.id} botId={botId} routine={routine} />
        ))}
        <CoachTextField
          label={t`Meal window starts`}
          type="time"
          value={foodWindowStart}
          onChange={(time) => setDraft({ ...draft, foodWindowStart: time })}
        />
        <ReminderSwitch
          label={t`Follow up after logging`}
          checked={followUp}
          onChange={(value) => setDraft({ ...draft, followUp: value })}
        />
        <ReminderSwitch
          label={t`Quiet hours`}
          checked={Boolean(quietHours)}
          onChange={(on) =>
            setDraft({ ...draft, quietHours: on ? { start: "21:00", end: "08:00" } : null })
          }
        />
        {quietHours ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <CoachTextField
              label={t`Quiet hours start`}
              type="time"
              value={quietHours.start}
              onChange={(start) => setDraft({ ...draft, quietHours: { ...quietHours, start } })}
            />
            <CoachTextField
              label={t`Quiet hours end`}
              type="time"
              value={quietHours.end}
              onChange={(end) => setDraft({ ...draft, quietHours: { ...quietHours, end } })}
            />
          </div>
        ) : null}
      </FieldGroup>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
      <Button
        type="submit"
        variant="brand"
        disabled={save.pending}
        className="justify-self-end"
      >{t`Save`}</Button>
    </form>
  );
}

function ReminderSwitch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="justify-between">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Field>
  );
}
