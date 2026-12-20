import { useLingui } from "@lingui/react/macro";
import type { CoachRouteSummary } from "@rakazo/contracts";
import { coachRouteHistory } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../../../components/ConfirmDialog";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachTextField } from "../coach-fields";
import { useCoachUnits } from "../coach-units";
import { CoachRouteSave } from "./coach-route-save";
import { CoachRunForm } from "./coach-run-form";

const CoachRoutePreview = lazy(() => import("./coach-route-preview"));

type View = { kind: "list" } | { kind: "save" } | { kind: "route"; id: string; plan?: boolean };

/** Saved routes: kept from recorded runs, renamed, deleted, and planned runs started on them. */
export function CoachRoutes({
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
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const [view, setView] = useState<View>({ kind: "list" });
  const routes = useQuery(queries.coach.training.routes.queryOptions({ input: { botId } }));
  const nested = useRef(onNested);
  nested.current = onNested;
  useEffect(() => {
    nested.current?.(view.kind === "list" ? undefined : () => setView({ kind: "list" }));
  }, [view]);
  if (view.kind === "save")
    return <RecordedRoutes botId={botId} onSaved={(id) => setView({ kind: "route", id })} />;
  const open = view.kind === "route" && routes.data?.routes.find(({ id }) => id === view.id);
  if (open && view.kind === "route")
    return view.plan ? (
      <CoachRunForm
        botId={botId}
        date={date}
        routeId={open.id}
        onDone={() => setView({ kind: "list" })}
      />
    ) : (
      <RouteDetail
        botId={botId}
        route={open}
        onPlan={() => setView({ ...view, plan: true })}
        onDeleted={() => setView({ kind: "list" })}
      />
    );
  return (
    <section className="grid gap-2">
      <div className="flex justify-end">
        <Button variant="secondary" size="sm" onClick={() => setView({ kind: "save" })}>
          <Plus />
          {t`Save a route`}
        </Button>
      </div>
      {routes.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {routes.error ? (
        <Notice tone="error">
          {routes.error.message}{" "}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void routes.refetch()}
          >{t`Retry`}</Button>
        </Notice>
      ) : null}
      {routes.isSuccess && !routes.data.routes.length ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t`No saved routes`}</EmptyTitle>
            <EmptyDescription>{t`Record a run on your phone, then save its route here.`}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      {routes.data?.routes.map((route) => (
        <button
          key={route.id}
          type="button"
          className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-3 text-start hover:bg-muted"
          onClick={() => setView({ kind: "route", id: route.id })}
        >
          <span className="truncate font-medium">{route.name}</span>
          <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
            {shown.distance(route.kilometers)}
          </span>
        </button>
      ))}
    </section>
  );
}

function RouteDetail({
  botId,
  route,
  onPlan,
  onDeleted,
}: {
  botId: string;
  route: CoachRouteSummary;
  onPlan: () => void;
  onDeleted: () => void;
}) {
  const { t } = useLingui();
  const shown = useCoachUnits();
  const queries = useSpaceQueries();
  const [step, setStep] = useState<"view" | "rename" | "delete">("view");
  const [name, setName] = useState(route.name);
  const full = useQuery(
    queries.coach.training.route.queryOptions({ input: { botId, id: route.id } }),
  );
  const runs = useQuery(queries.coach.training.runs.queryOptions({ input: { botId } }));
  const history = coachRouteHistory(runs.data?.runs ?? [], route.id);
  const change = useSave<"rename" | "delete", unknown>({
    save: async (action, rpc) => {
      const target = { botId, id: route.id, expectedRevision: route.revision };
      return action === "rename"
        ? rpc.coach.training.renameRoute({ ...target, name: name.trim() })
        : rpc.coach.remove(target);
    },
    stale: [
      queries.coach.training.routes.key({ input: { botId } }),
      queries.coach.training.route.key({ input: { botId, id: route.id } }),
    ],
    onSaved: (_saved, action) => (action === "delete" ? onDeleted() : setStep("view")),
  });
  return (
    <section className="grid gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <SectionHeading>{route.name}</SectionHeading>
          <span className="text-body text-muted-foreground tabular-nums">
            {shown.distance(route.kilometers)}
          </span>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon" aria-label={t`More actions`} />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => setStep("rename")}>
              <Pencil />
              {t`Rename route`}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setStep("delete")}>
              <Trash2 />
              {t`Delete route`}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {full.data ? (
        <Suspense>
          <CoachRoutePreview points={full.data.entry.route.points} />
        </Suspense>
      ) : null}
      {step === "rename" ? (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.run("rename");
          }}
        >
          <CoachTextField label={t`Route name`} value={name} maxLength={120} onChange={setName} />
          <Button type="submit" disabled={change.pending || !name.trim()}>{t`Rename`}</Button>
          <Button variant="secondary" onClick={() => setStep("view")}>{t`Cancel`}</Button>
        </form>
      ) : (
        <div>
          <Button onClick={onPlan}>{t`Plan a run here`}</Button>
        </div>
      )}
      {change.error && step === "rename" ? (
        <Notice tone="error">{change.error.message}</Notice>
      ) : null}
      {history.length ? (
        <section className="grid gap-2">
          <SectionHeading variant="label">{t`Runs on this route`}</SectionHeading>
          {history.map((run) => (
            <div
              key={run.id}
              className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border p-3"
            >
              <span className="truncate">{run.entry.name}</span>
              <span className="flex shrink-0 gap-3 text-body-sm text-muted-foreground">
                {run.entry.status === "skipped" ? <span>{t`Skipped`}</span> : null}
                <time dateTime={run.date}>{run.date}</time>
              </span>
            </div>
          ))}
        </section>
      ) : null}
      {step === "delete" ? (
        <ConfirmDialog
          title={t`Delete this route?`}
          description={t`Runs planned on it keep their plan without the route.`}
          confirmLabel={t`Delete route`}
          busy={change.pending}
          error={change.error?.message}
          onCancel={() => setStep("view")}
          onConfirm={() => change.run("delete")}
        />
      ) : null}
    </section>
  );
}

/** Recent cardio with a recorded route, each ready to save. */
function RecordedRoutes({ botId, onSaved }: { botId: string; onSaved: (id: string) => void }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [cursor, setCursor] = useState<string>();
  const cardio = useQuery(
    queries.coach.entries.queryOptions({ input: { botId, kind: "cardio", cursor } }),
  );
  const recorded = (cardio.data?.entries ?? []).filter(
    ({ entry }) => entry.kind === "cardio" && entry.route,
  );
  return (
    <section className="grid gap-3">
      <SectionHeading>{t`Recorded runs`}</SectionHeading>
      {cardio.isPending ? <Spinner aria-label={t`Loading…`} /> : null}
      {cardio.error ? (
        <Notice tone="error">
          {cardio.error.message}{" "}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void cardio.refetch()}
          >{t`Retry`}</Button>
        </Notice>
      ) : null}
      {cardio.isSuccess && !recorded.length ? (
        <p className="text-body text-muted-foreground">{t`No recorded routes on this page.`}</p>
      ) : null}
      {recorded.map((record) => (
        <div key={record.id} className="grid gap-2 rounded-lg border border-border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium">
              {record.entry.kind === "cardio" ? record.entry.name : null}
            </span>
            <time className="shrink-0 text-body-sm text-muted-foreground" dateTime={record.date}>
              {record.date}
            </time>
          </div>
          <CoachRouteSave botId={botId} cardio={record} onSaved={onSaved} />
        </div>
      ))}
      {cardio.data?.cursor ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setCursor(cardio.data?.cursor ?? undefined)}
          >
            {t`Older cardio`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
