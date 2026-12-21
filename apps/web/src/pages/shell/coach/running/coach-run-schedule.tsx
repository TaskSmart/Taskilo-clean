import { useLingui } from "@lingui/react/macro";
import type { CoachRunRecord } from "@rakazo/contracts";
import { coachDate, coachRunSchedule } from "@rakazo/core";
import { Button, Empty, EmptyHeader, EmptyTitle, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Notice } from "../../../../components/Notice";
import { useSpaceQueries } from "../../../../lib/query/query";
import { CoachRunDetail } from "./coach-run-detail";
import { CoachRunForm, CoachRunTargets } from "./coach-run-form";

type View =
  | { kind: "list" }
  | { kind: "history" }
  | { kind: "plan" }
  | { kind: "run"; id: string; edit?: boolean };

/** Planned runs and what became of them. `date` is the day a new run is planned for. */
export function CoachRunSchedule({
  botId,
  date,
  onNested,
}: {
  botId: string;
  date: string;
  /** Called with a way back to the list while an inner view shows, and with nothing at the list. */
  onNested?: (back: (() => void) | undefined) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [view, setView] = useState<View>({ kind: "list" });
  const runs = useQuery(queries.coach.training.runs.queryOptions({ input: { botId } }));
  const schedule = coachRunSchedule(runs.data?.runs ?? [], coachDate());
  const list = () => setView({ kind: "list" });
  const nested = useRef(onNested);
  nested.current = onNested;
  useEffect(() => {
    nested.current?.(view.kind === "list" ? undefined : () => setView({ kind: "list" }));
  }, [view]);

  if (view.kind === "plan") return <CoachRunForm botId={botId} date={date} onDone={list} />;
  const open = view.kind === "run" && runs.data?.runs.find(({ id }) => id === view.id);
  if (open && view.kind === "run")
    return view.edit ? (
      <CoachRunForm
        botId={botId}
        run={open}
        date={open.date}
        onDone={() => setView({ kind: "run", id: open.id })}
      />
    ) : (
      <CoachRunDetail
        botId={botId}
        run={open}
        onEdit={() => setView({ ...view, edit: true })}
        onClose={list}
      />
    );
  const row = (run: CoachRunRecord) => (
    <RunRow key={run.id} run={run} onOpen={() => setView({ kind: "run", id: run.id })} />
  );
  if (view.kind === "history")
    return (
      <section className="grid gap-2">
        <SectionHeading>{t`Run history`}</SectionHeading>
        {schedule.history.map(row)}
      </section>
    );
  return (
    <div className="grid gap-6">
      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionHeading>{t`Planned runs`}</SectionHeading>
          <Button variant="secondary" size="sm" onClick={() => setView({ kind: "plan" })}>
            <Plus />
            {t`Plan run`}
          </Button>
        </div>
        {runs.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
        {runs.error ? (
          <Notice tone="error">
            {runs.error.message}{" "}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void runs.refetch()}
            >{t`Retry`}</Button>
          </Notice>
        ) : null}
        {runs.isSuccess && !schedule.upcoming.length && !schedule.missed.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t`No runs planned`}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : null}
        {schedule.upcoming.map(row)}
      </section>
      {schedule.missed.length ? (
        <section className="grid gap-2">
          <SectionHeading>{t`Missed`}</SectionHeading>
          {schedule.missed.map(row)}
        </section>
      ) : null}
      {schedule.history.length ? (
        <button
          type="button"
          className="flex items-center justify-between gap-2 rounded-lg border border-border p-3 text-start hover:bg-muted"
          onClick={() => setView({ kind: "history" })}
        >
          <span className="font-medium">{t`Run history`}</span>
          <span className="flex items-center gap-1 text-body-sm text-muted-foreground tabular-nums">
            {schedule.history.length}
            <ChevronRight className="size-4" />
          </span>
        </button>
      ) : null}
    </div>
  );
}

function RunRow({ run, onOpen }: { run: CoachRunRecord; onOpen: () => void }) {
  const { t } = useLingui();
  const { entry } = run;
  return (
    <button
      type="button"
      className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-3 text-start hover:bg-muted"
      onClick={onOpen}
    >
      <span className="grid min-w-0 gap-1">
        <span className="truncate font-medium">{entry.name}</span>
        <span className="text-body-sm text-muted-foreground">
          {entry.status === "completed" ? (
            t`Completed`
          ) : entry.status === "skipped" ? (
            t`Skipped`
          ) : (
            <CoachRunTargets run={entry} />
          )}
        </span>
      </span>
      <time className="shrink-0 text-body-sm text-muted-foreground" dateTime={run.date}>
        {run.date}
      </time>
    </button>
  );
}
