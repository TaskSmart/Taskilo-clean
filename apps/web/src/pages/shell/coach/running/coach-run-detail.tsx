import { useLingui } from "@lingui/react/macro";
import type { CoachRunRecord } from "@rakazo/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  SectionHeading,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { ConfirmDialog } from "../../../../components/ConfirmDialog";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachTextField } from "../coach-fields";
import { CoachRouteSave } from "./coach-route-save";
import { CoachRunComplete } from "./coach-run-complete";
import { CoachRunEffort } from "./coach-run-effort";
import { CoachRunTargets } from "./coach-run-form";

const CoachRecordDialog = lazy(() => import("../coach-record-dialog"));
const CoachRoutePreview = lazy(() => import("./coach-route-preview"));

/** A run read first: its plan, then what can be done with it. */
export function CoachRunDetail({
  botId,
  run,
  onEdit,
  onClose,
}: {
  botId: string;
  run: CoachRunRecord;
  onEdit: () => void;
  /** After the run is deleted or done with. */
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [step, setStep] = useState<"view" | "complete" | "move" | "skip" | "delete">("view");
  const [date, setDate] = useState(run.date);
  const [cardioOpen, setCardioOpen] = useState(false);
  const { entry } = run;
  const runs = queries.coach.training.runs.key({ input: { botId } });
  const route = useQuery({
    ...queries.coach.training.route.queryOptions({ input: { botId, id: entry.routeId ?? "" } }),
    enabled: Boolean(entry.routeId),
  });
  const cardio = useQuery({
    ...queries.coach.entry.queryOptions({ input: { botId, id: entry.cardioId ?? "" } }),
    enabled: Boolean(entry.cardioId),
  });
  const change = useSave<"move" | "skip" | "delete", unknown>({
    save: async (action, rpc) => {
      const target = { botId, id: run.id, expectedRevision: run.revision };
      if (action === "move") return rpc.coach.training.moveRun({ ...target, date });
      if (action === "skip") return rpc.coach.training.skipRun(target);
      return rpc.coach.remove(target);
    },
    stale: [runs],
    onSaved: (_saved, action) => (action === "delete" ? onClose() : setStep("view")),
  });
  if (step === "complete")
    return <CoachRunComplete botId={botId} run={run} onDone={() => setStep("view")} />;
  const status =
    entry.status === "completed"
      ? t`Completed on ${run.date}`
      : entry.status === "skipped"
        ? t`Skipped`
        : run.date;
  return (
    <section className="grid gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <SectionHeading>{entry.name}</SectionHeading>
          <span className="text-body text-muted-foreground">{status}</span>
          <span className="text-body">
            <CoachRunTargets run={entry} />
          </span>
          {route.data ? <span className="text-body">{route.data.entry.name}</span> : null}
          {entry.notes ? <p className="text-body whitespace-pre-wrap">{entry.notes}</p> : null}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={t`More actions`} />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {entry.status === "planned" ? (
              <DropdownMenuItem onClick={onEdit}>
                <Pencil />
                {t`Edit run`}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem variant="destructive" onClick={() => setStep("delete")}>
              <Trash2 />
              {t`Delete run`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {route.data ? (
        <Suspense>
          <CoachRoutePreview points={route.data.entry.route.points} />
        </Suspense>
      ) : null}
      {entry.status === "planned" && step === "move" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.run("move");
          }}
        >
          <CoachTextField label={t`New date`} type="date" value={date} onChange={setDate} />
          <Button type="submit" disabled={change.pending || !date || date === run.date}>
            {t`Move run`}
          </Button>
          <Button variant="secondary" onClick={() => setStep("view")}>{t`Cancel`}</Button>
        </form>
      ) : null}
      {entry.status === "planned" && step !== "move" ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setStep("complete")}>{t`Complete run`}</Button>
          <Button variant="secondary" onClick={() => setStep("move")}>{t`Change date`}</Button>
          <Button variant="secondary" onClick={() => setStep("skip")}>{t`Skip`}</Button>
        </div>
      ) : null}
      {entry.status === "completed" && cardio.data?.entry.kind === "cardio" ? (
        <CoachRunEffort botId={botId} cardio={{ ...cardio.data, entry: cardio.data.entry }} />
      ) : null}
      {entry.status === "completed" && cardio.data ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setCardioOpen(true)}>{t`Open cardio`}</Button>
        </div>
      ) : null}
      {cardio.data?.entry.kind === "cardio" && cardio.data.entry.route && !entry.routeId ? (
        <CoachRouteSave botId={botId} cardio={cardio.data} />
      ) : null}
      {change.error && step === "move" ? (
        <Notice tone="error">{change.error.message}</Notice>
      ) : null}
      {step === "skip" || step === "delete" ? (
        <ConfirmDialog
          title={step === "skip" ? t`Skip this run?` : t`Delete this run?`}
          confirmLabel={step === "skip" ? t`Skip run` : t`Delete run`}
          variant={step === "skip" ? "default" : "destructive"}
          busy={change.pending}
          error={change.error?.message}
          onCancel={() => setStep("view")}
          onConfirm={() => change.run(step)}
        />
      ) : null}
      {cardioOpen && entry.cardioId ? (
        <Suspense>
          <CoachRecordDialog
            botId={botId}
            id={entry.cardioId}
            onClose={() => setCardioOpen(false)}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
