import { Trans, useLingui } from "@lingui/react/macro";
import { localTimezone, sameTimeZone, timezoneOptions } from "@rakazo/contracts";
import { Button, Label, OptionSelect } from "@rakazo/ui-web";
import { useId } from "react";
import { useSave } from "../lib/query/query";

export function TimezoneSettings({
  timezone,
  onChange,
}: {
  timezone: string | null;
  onChange: (zone: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const id = useId();
  const device = localTimezone();
  const selected = timezone ?? device;
  const update = useSave({ save: (zone: string) => onChange(zone) });
  function save(zone: string) {
    if (zone !== timezone) update.run(zone);
  }
  return (
    <section className="rounded-xl border border-border px-4 py-4" data-testid="timezone-settings">
      <Label htmlFor={id}>
        <Trans>Timezone</Trans>
      </Label>
      <OptionSelect
        id={id}
        className="mt-3"
        value={selected}
        disabled={update.pending}
        onValueChange={(event) => void save(event)}
        options={[...timezoneOptions(selected).map((zone) => ({ value: zone, label: zone }))]}
      />
      {!sameTimeZone(selected, device) ? (
        <Button
          className="mt-3"
          variant="secondary"
          disabled={update.pending}
          onClick={() => void save(device)}
        >
          <Trans>Use device timezone</Trans>
        </Button>
      ) : null}
      {update.error ? (
        <p role="alert" className="mt-2 text-body text-destructive">
          {t`Couldn't update your timezone`}
        </p>
      ) : null}
    </section>
  );
}
