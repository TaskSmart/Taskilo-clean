import { Trans, useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import { Button, buttonVariants, SectionHeading, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { useSpaceQueries } from "../../lib/query/query";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function Metrics({
  title,
  items,
  children,
}: {
  title: string;
  items: [string, number | string][];
  children?: ReactNode;
}) {
  const { i18n } = useLingui();
  const number = new Intl.NumberFormat(i18n.locale);
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
      <SectionHeading as="h2">{title}</SectionHeading>
      <dl className="mt-2 divide-y">
        {items.map(([label, value]) => (
          <div className="flex items-center justify-between gap-3 py-2.5 text-body" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="shrink-0 font-medium tabular-nums">
              {typeof value === "number" ? number.format(value) : value}
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </section>
  );
}

export function AccessAlerts() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data } = useQuery({
    ...queries.adminDashboard.accessSummary.queryOptions(),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const previous = useRef<typeof data>(undefined);
  useEffect(() => {
    const before = previous.current;
    previous.current = data;
    if (!before || !data) return;
    if (data.latestFailure && data.latestFailure !== before.latestFailure)
      toast.error(data.failedSources ? t`Repeated sign-in failures detected` : t`Sign-in failed`);
    if (data.latestLogin && data.latestLogin !== before.latestLogin) {
      if (data.unusual > before.unusual) toast.error(t`Sign-in after repeated failures`);
      else if (data.newClients > before.newClients)
        toast.info(t`Sign-in from an unfamiliar client`);
      else toast.info(t`New sign-in`);
    }
  }, [data, t]);
  return null;
}

export function AccessOverview() {
  const now = useNow(5000);
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const presence = useQuery({
    ...queries.adminDashboard.presence.queryOptions(),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const result = useQuery({
    ...queries.adminDashboard.accessSummary.queryOptions(),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  if (result.isPending) return <AdminSkeleton />;
  if (result.isError)
    return <AdminRetry error={result.error} retry={() => void result.refetch()} />;
  const data = result.data;
  return (
    <Metrics
      title={t`Account access`}
      items={[
        [
          t`Online now`,
          presence.isError
            ? t`Unavailable`
            : (presence.data?.reduce(
                (sum, bucket) => sum + (Date.parse(bucket.until) > now ? bucket.accounts : 0),
                0,
              ) ?? "…"),
        ],
        [t`Sign-ins in 24 hours`, data.signIns],
        [t`Unique accounts in 24 hours`, data.signedInAccounts],
        [t`Failed sign-ins in 24 hours`, data.failures],
        [t`New clients in 24 hours`, data.newClients],
        [t`IPs with 5+ failures in 15 min`, data.failedSources],
        [t`Sign-ins after repeated failures`, data.unusual],
        [t`Unexpired sessions`, data.sessions],
        [t`Accounts with requests in 5 minutes`, data.recentAccounts],
      ]}
    >
      <Link
        to="/admin?section=security"
        className={buttonVariants({ variant: "ghost", size: "sm", className: "mt-1" })}
      >
        <Trans>View sign-ins</Trans>
        <ArrowRight aria-hidden="true" />
      </Link>
    </Metrics>
  );
}
export function AdminOperations() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const result = useQuery({
    ...queries.adminDashboard.operations.queryOptions(),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  if (result.isPending) return <AdminSkeleton />;
  if (result.isError)
    return <AdminRetry error={result.error} retry={() => void result.refetch()} />;
  const data = result.data;
  const time = new Date(data.at).toLocaleTimeString(i18n.locale);
  const size = new Intl.NumberFormat(i18n.locale, {
    style: "unit",
    unit: "megabyte",
    maximumFractionDigits: 1,
  }).format(data.databaseBytes / 1000000);
  const minutes = new Intl.NumberFormat(i18n.locale, { style: "unit", unit: "minute" }).format(
    Math.floor(data.uptimeSeconds / 60),
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
        <Trans>Checked at {time}</Trans>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t`Refresh`}
          disabled={result.isFetching}
          onClick={() => void result.refetch()}
        >
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Metrics
          title={t`Database`}
          items={[
            [t`Storage used`, size],
            [t`Connections`, data.connections],
            [t`Active queries visible to the API`, data.activeQueries],
            [t`Deadlocks since statistics reset`, data.deadlocks],
          ]}
        />
        <Metrics
          title={t`Host`}
          items={[
            [t`Logical CPUs`, data.host.cpus],
            [t`Load (1 min)`, data.host.load?.toFixed(2) ?? t`Unavailable`],
            [
              t`Memory in use`,
              `${((data.host.totalBytes - data.host.freeBytes) / 1073741824).toFixed(1)} / ${(data.host.totalBytes / 1073741824).toFixed(1)} GiB`,
            ],
          ]}
        />
        <Metrics
          title={t`API and runs`}
          items={[
            [t`API uptime`, minutes],
            [t`Running`, data.running],
            [t`Queued`, data.queued],
            [t`Completed in 24 hours`, data.completed],
            [t`Failed in 24 hours`, data.failed],
          ]}
        />
        <Metrics
          title={t`Background jobs`}
          items={
            data.jobs
              ? [
                  [t`Due`, data.jobs.ready],
                  [t`Scheduled`, data.jobs.scheduled],
                  [t`Locked`, data.jobs.locked],
                  [t`Retries exhausted`, data.jobs.exhausted],
                ]
              : []
          }
        >
          {!data.jobs ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Queue statistics are unavailable.</Trans>
            </p>
          ) : null}
        </Metrics>
      </div>
    </div>
  );
}
export function AdminFinance() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const result = useQuery({
    ...queries.adminDashboard.finance.queryOptions(),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  if (result.isPending) return <AdminSkeleton />;
  if (result.isError)
    return <AdminRetry error={result.error} retry={() => void result.refetch()} />;
  const data = result.data;
  const value = new Intl.NumberFormat(i18n.locale, { style: "currency", currency: "USD" }).format(
    Number(data.purchasedMicros) / 1000000,
  );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Metrics
        title={t`Subscriptions`}
        items={[
          [t`Active`, data.active],
          [t`Trial`, data.trial],
          [t`Past due or unpaid`, data.overdue],
          [t`Ending this period`, data.cancelling],
        ]}
      />
      <Metrics
        title={t`Model credits`}
        items={[
          [t`Purchases in 30 UTC days`, data.purchases],
          [t`Credit value in 30 UTC days`, value],
          [t`Pending entries`, data.pending],
        ]}
      />
    </div>
  );
}
