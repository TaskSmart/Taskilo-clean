import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { CoachImportKind, CoachImportPreview } from "@rakazo/contracts";
import { COACH_IMPORT_MAX_BYTES } from "@rakazo/contracts";
import { coachHistoryFile } from "@rakazo/core";
import { Button, Checkbox, Field, FieldGroup, FieldLabel } from "@rakazo/ui-web";
import { useId, useRef, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

export function CoachImport({ botId }: { botId: string }) {
  const { t } = useLingui();
  const id = useId();
  const choose = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<{ archive: string; preview: CoachImportPreview }>();
  const [selected, setSelected] = useState<CoachImportKind[]>([]);
  const [imported, setImported] = useState<number>();
  const names = { meal: t`Meals`, cardio: t`Cardio` };
  const kinds = ["meal", "cardio"] as const;
  const queries = useSpaceQueries();
  const preview = useSave({
    save: async (file: File, rpc) => {
      if (file.size > COACH_IMPORT_MAX_BYTES)
        throw new Error(t`Choose a JSON export smaller than 5 MB.`);
      const archive = coachHistoryFile(await file.text());
      if (!archive) throw new Error(t`Choose a complete activity export in JSON format.`);
      return { archive, preview: await rpc.coach.previewImport({ botId, archive }) };
    },
    onSaved: (review) => {
      setReview(review);
      setSelected(kinds.filter((kind) => review.preview.counts[kind].ready > 0));
    },
  });
  const apply = useSave({
    save: (action: { archive: string; fingerprint: string; kinds: CoachImportKind[] }, rpc) =>
      rpc.coach.importHistory({ botId, ...action }),
    stale: [queries.coach.entries.key(), queries.coach.today.key(), queries.coach.progress.key()],
    onSaved: ({ imported }) => {
      setImported(imported);
      setReview(undefined);
    },
  });
  const error = preview.error ?? apply.error;
  return (
    <div className="grid gap-4">
      <input
        type="file"
        accept=".json,application/json"
        className="hidden"
        ref={choose}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) {
            setReview(undefined);
            setImported(undefined);
            preview.run(file);
          }
          event.currentTarget.value = "";
        }}
      />
      <Button
        type="button"
        variant="secondary"
        className="justify-self-start"
        disabled={preview.pending || apply.pending}
        onClick={() => choose.current?.click()}
      >
        {preview.pending ? t`Reading export…` : t`Choose JSON export`}
      </Button>
      {imported === undefined && !review ? (
        <p className="text-body-sm text-muted-foreground">{t`Import meals and cardio from your previous activity export.`}</p>
      ) : null}
      {review ? (
        <>
          <FieldGroup>
            {kinds.map((kind) => {
              const { ready, existing, skipped } = review.preview.counts[kind];
              return (
                <Field key={kind} orientation="horizontal" className="items-start">
                  <Checkbox
                    id={`${id}-${kind}`}
                    checked={selected.includes(kind)}
                    disabled={!ready || apply.pending}
                    onCheckedChange={(on) =>
                      setSelected(
                        on ? [...selected, kind] : selected.filter((entry) => entry !== kind),
                      )
                    }
                  />
                  <div className="grid gap-1">
                    <FieldLabel htmlFor={`${id}-${kind}`}>{names[kind]}</FieldLabel>
                    <p className="text-body-sm text-muted-foreground">{t`${ready} ready, ${existing} already saved, ${skipped} skipped`}</p>
                  </div>
                </Field>
              );
            })}
          </FieldGroup>
          <Button
            className="justify-self-end"
            disabled={!selected.length || apply.pending}
            onClick={() =>
              apply.run({
                archive: review.archive,
                fingerprint: review.preview.fingerprint,
                kinds: selected,
              })
            }
          >
            {apply.pending ? t`Importing…` : t`Import selected`}
          </Button>
        </>
      ) : null}
      {imported !== undefined ? (
        <p role="status">
          {plural(imported, { one: "Imported # entry.", other: "Imported # entries." })}
        </p>
      ) : null}
      {error ? <Notice tone="error">{error.message}</Notice> : null}
    </div>
  );
}
