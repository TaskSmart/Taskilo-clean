import { useLingui } from "@lingui/react/macro";
import type { CoachEntry, CoachPayload } from "@rakazo/contracts";
import { Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useId } from "react";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";

const NOT_RATED = "none";

export type CoachCardioRecord = Omit<CoachEntry, "entry"> & {
  entry: Extract<CoachPayload, { kind: "cardio" }>;
};

/** How hard a completed run felt, saved on its cardio record. Imported cardio is read-only. */
export function CoachRunEffort({ botId, cardio }: { botId: string; cardio: CoachCardioRecord }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const field = useId();
  const save = useSave({
    save: (effort: number | null, rpc) =>
      rpc.coach.save({
        botId,
        id: cardio.id,
        date: cardio.date,
        expectedRevision: cardio.revision,
        entry: { ...cardio.entry, effort },
      }),
    stale: [
      queries.coach.entry.key({ input: { botId, id: cardio.id } }),
      queries.coach.entries.key(),
    ],
  });
  const effort = cardio.entry.effort ?? null;
  if (cardio.entry.source)
    return effort ? <p className="text-body">{t`Effort ${effort} of 10`}</p> : null;
  return (
    <Field>
      <FieldLabel htmlFor={field}>{t`How hard was it?`}</FieldLabel>
      <OptionSelect
        id={field}
        value={effort ? String(effort) : NOT_RATED}
        disabled={save.pending}
        options={[
          { label: t`Not rated`, value: NOT_RATED },
          ...Array.from({ length: 10 }, (_, index) => {
            const value = index + 1;
            return {
              label: value === 1 ? t`1, easy` : value === 10 ? t`10, all out` : String(value),
              value: String(value),
            };
          }),
        ]}
        onValueChange={(value) => save.run(value === NOT_RATED ? null : Number(value))}
      />
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
    </Field>
  );
}
