import { useLingui } from "@lingui/react/macro";
import type { CoachRunManualCardio, CoachRunRecord } from "@rakazo/contracts";
import {
  Button,
  FieldGroup,
  RadioGroup,
  RadioGroupItem,
  SectionHeading,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { newClientId } from "../../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachNumberField, CoachTextField } from "../coach-fields";
import { useCoachUnits } from "../coach-units";

/** Completes a planned run with cardio already logged, or with one entered here. */
export function CoachRunComplete({
  botId,
  run,
  onDone,
}: {
  botId: string;
  run: CoachRunRecord;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const [source, setSource] = useState<"logged" | "manual">("logged");
  const [cursor, setCursor] = useState<string>();
  const [cardioId, setCardioId] = useState<string>();
  const [manual, setManual] = useState<CoachRunManualCardio>(() => ({
    id: newClientId(),
    date: run.date,
    minutes: run.entry.minutes ?? 0,
    kilometers: run.entry.kilometers,
    effort: null,
    notes: "",
  }));
  const cardio = useQuery({
    ...queries.coach.entries.queryOptions({ input: { botId, kind: "cardio", cursor } }),
    enabled: source === "logged",
  });
  const complete = useSave({
    save: (done: { cardioId: string } | { cardio: CoachRunManualCardio }, rpc) =>
      rpc.coach.training.completeRun({
        botId,
        id: run.id,
        expectedRevision: run.revision,
        done,
      }),
    stale: [
      queries.coach.training.runs.key({ input: { botId } }),
      queries.coach.entries.key(),
      queries.coach.today.key(),
      queries.coach.progress.key(),
    ],
    onSaved: onDone,
    closesScreen: true,
  });
  const change = (patch: Partial<CoachRunManualCardio>) =>
    setManual((now) => ({ ...now, ...patch }));
  const ready =
    source === "logged" ? Boolean(cardioId) : manual.minutes > 0 && Boolean(manual.date);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (source === "logged" && cardioId) complete.run({ cardioId });
        if (source === "manual") complete.run({ cardio: manual });
      }}
    >
      <SectionHeading>{t`Complete ${run.entry.name}`}</SectionHeading>
      <ToggleGroup
        aria-label={t`How the run was logged`}
        variant="segmented"
        size="sm"
        spacing={1}
        className="grid w-64 grid-cols-2"
        value={[source]}
        onValueChange={([next]) => {
          if (next === "logged" || next === "manual") setSource(next);
        }}
      >
        <ToggleGroupItem value="logged">{t`Logged cardio`}</ToggleGroupItem>
        <ToggleGroupItem value="manual">{t`Enter by hand`}</ToggleGroupItem>
      </ToggleGroup>
      {source === "logged" ? (
        <div className="grid gap-2">
          {cardio.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
          {cardio.error ? <Notice tone="error">{cardio.error.message}</Notice> : null}
          {cardio.data && !cardio.data.entries.length ? (
            <p className="text-body text-muted-foreground">{t`No cardio logged yet.`}</p>
          ) : null}
          <RadioGroup
            aria-label={t`Cardio`}
            className="grid gap-2"
            value={cardioId ?? null}
            onValueChange={(value) => setCardioId(String(value))}
          >
            {cardio.data?.entries.map((record) =>
              record.entry.kind === "cardio" ? (
                // biome-ignore lint/a11y/noLabelWithoutControl: the wrapped RadioGroupItem is the control.
                <label
                  key={record.id}
                  className="flex min-w-0 items-center gap-3 rounded-lg border border-border p-3 hover:bg-muted"
                >
                  <RadioGroupItem value={record.id} />
                  <span className="grid min-w-0 flex-1 gap-1">
                    <span className="truncate font-medium">{record.entry.name}</span>
                    <span className="flex gap-3 text-body-sm text-muted-foreground tabular-nums">
                      <span>{t`${Math.round(record.entry.minutes)} min`}</span>
                      {record.entry.kilometers ? (
                        <span>{shown.distance(record.entry.kilometers)}</span>
                      ) : null}
                    </span>
                  </span>
                  <time
                    className="shrink-0 text-body-sm text-muted-foreground"
                    dateTime={record.date}
                  >
                    {record.date}
                  </time>
                </label>
              ) : null,
            )}
          </RadioGroup>
          {cardio.data?.cursor ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCursor(cardio.data?.cursor ?? undefined)}
            >
              {t`Older cardio`}
            </Button>
          ) : null}
        </div>
      ) : (
        <FieldGroup>
          <CoachTextField
            label={t`Date`}
            type="date"
            value={manual.date}
            onChange={(date) => change({ date })}
          />
          <div className="grid gap-3 sm:grid-cols-3">
            <CoachNumberField
              label={t`Time (minutes)`}
              value={manual.minutes || null}
              onChange={(minutes) => change({ minutes: minutes ?? 0 })}
            />
            <CoachNumberField
              label={t`Distance (${shown.distanceUnit})`}
              value={manual.kilometers === null ? null : shown.distanceField(manual.kilometers)}
              onChange={(distance) => change({ kilometers: shown.storeDistance(distance || null) })}
            />
            <CoachNumberField
              label={t`Effort (1 to 10)`}
              value={manual.effort}
              step={1}
              min={1}
              onChange={(effort) =>
                change({ effort: effort ? Math.min(10, Math.max(1, Math.round(effort))) : null })
              }
            />
          </div>
          <CoachTextField
            label={t`Notes`}
            value={manual.notes}
            multiline
            maxLength={2000}
            onChange={(notes) => change({ notes })}
          />
        </FieldGroup>
      )}
      {complete.error ? <Notice tone="error">{complete.error.message}</Notice> : null}
      <div>
        <Button type="submit" disabled={complete.pending || !ready}>{t`Complete run`}</Button>
      </div>
    </form>
  );
}
