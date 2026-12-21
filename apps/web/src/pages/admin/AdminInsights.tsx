import { Trans, useLingui } from "@lingui/react/macro";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";
import { Metrics } from "./AdminMetrics";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AdoptionReport() {
  const queries = useSpaceQueries();
  const { t, i18n } = useLingui();
  const result = useQuery({
    ...queries.adminDashboard.adoption.queryOptions(),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  if (result.isPending) return <AdminSkeleton />;
  if (result.isError)
    return <AdminRetry error={result.error} retry={() => void result.refetch()} />;
  const data = result.data;
  const day = new Intl.DateTimeFormat(i18n.locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Metrics
        title={t`Coach`}
        items={[
          [t`Bots from the Coach template`, data.coachBots],
          [t`Accounts with entries`, data.coachUsers],
          [t`Accounts updating entries in 30 days`, data.coachActive],
        ]}
      />
      <Metrics
        title={t`Automation`}
        items={[
          [t`Active routines`, data.activeRoutines],
          [t`Failed routine runs in 30 days`, data.failedRoutines],
          [t`Failed tool calls in 30 days`, data.toolFailures],
        ]}
      />
      <Metrics
        title={t`Bots by template`}
        items={data.templates.map((row) => [row.name, row.total])}
      >
        {!data.templates.length ? (
          <p className="text-body-sm text-muted-foreground">
            <Trans>No active bots from templates</Trans>
          </p>
        ) : null}
      </Metrics>
      <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
        <SectionHeading as="h2">
          <Trans>Daily activity</Trans>
        </SectionHeading>
        <p className="mt-1 text-body-sm text-muted-foreground">
          <Trans>
            Users who started runs, bots used, routine runs and people adding Coach entries (UTC).
          </Trans>
        </p>
        <div className="mt-3 max-h-64 overflow-auto">
          <table className="w-full text-end text-body-sm tabular-nums">
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                {[t`Date`, t`Users`, t`Bots`, t`Runs`, t`Coach`].map((label) => (
                  <th className="px-1 py-2 text-end font-medium first:text-start" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.date} className="border-t">
                  <th className="whitespace-nowrap px-1 py-2 text-start font-normal">
                    {day.format(new Date(d.date))}
                  </th>
                  <td>{d.active}</td>
                  <td>{d.bots}</td>
                  <td>{d.routines}</td>
                  <td>{d.coach}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function SpendReport() {
  const queries = useSpaceQueries();
  const { t, i18n } = useLingui();
  const result = useQuery({
    ...queries.adminDashboard.spend.queryOptions(),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const revenue = useQuery({
    ...queries.adminDashboard.revenue.queryOptions(),
    enabled: false,
    retry: false,
    gcTime: 0,
  });
  if (result.isPending) return <AdminSkeleton />;
  if (result.isError)
    return <AdminRetry error={result.error} retry={() => void result.refetch()} />;
  const data = result.data;
  const money = new Intl.NumberFormat(i18n.locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
  const cash = revenue.data;
  const available =
    !revenue.isError &&
    !revenue.isFetching &&
    cash &&
    !cash.unavailable &&
    !cash.failed &&
    !cash.excluded;
  const net = available ? (cash.paidCents - cash.reversedCents) / 100 : 0;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Metrics
        title={t`Month to date (UTC)`}
        items={[
          [t`Active paid accounts`, data.paying],
          [t`Subscriptions started`, data.started],
          [t`Subscriptions ended`, data.ended],
          [t`Reported AI cost`, money.format(data.totalUsd)],
          [t`Hosted AI cost`, money.format(data.hostedUsd)],
          [t`Calls without a price`, data.unpriced],
        ]}
      />
      <Metrics
        title={t`Plan payments this month`}
        items={
          available
            ? [
                [t`Paying customers`, cash.payers],
                [t`Paid invoices`, money.format(cash.paidCents / 100)],
                [t`Fully reversed`, money.format(cash.reversedCents / 100)],
                [t`Net after full reversals`, money.format(net)],
                ...(!data.unpriced
                  ? [
                      [t`Less hosted AI cost`, money.format(net - data.hostedUsd)] as [
                        string,
                        string,
                      ],
                    ]
                  : []),
              ]
            : []
        }
      >
        {cash?.unavailable ? (
          <p className="text-body-sm text-muted-foreground">
            <Trans>Payment reporting is unavailable for this deployment.</Trans>
          </p>
        ) : (
          <>
            <p className="mb-3 text-body-sm text-muted-foreground">
              {revenue.isError || (cash && !available) ? (
                <Trans>Incomplete payment records. Totals withheld.</Trans>
              ) : (
                <Trans>
                  USD plan invoices issued this month. Partial refunds and other expenses are
                  excluded.
                </Trans>
              )}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={revenue.isFetching}
              onClick={() => void revenue.refetch()}
            >
              {revenue.isFetching ? (
                <Trans>Checking payments…</Trans>
              ) : (
                <Trans>Check payments</Trans>
              )}
            </Button>
          </>
        )}
      </Metrics>
      {data.bots.length ? (
        <Ranking title={t`Highest bot costs this month`} rows={data.bots} money={money} />
      ) : null}
      {data.accounts.length ? (
        <Ranking title={t`Highest account costs this month`} rows={data.accounts} money={money} />
      ) : null}
    </div>
  );
}
function Ranking({
  title,
  rows,
  money,
}: {
  title: string;
  rows: { name: string; cost: number }[];
  money: Intl.NumberFormat;
}) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4 sm:p-5">
      <SectionHeading as="h2">{title}</SectionHeading>
      <ol className="mt-2 divide-y">
        {rows.map((row, i) => (
          <li key={row.name + i} className="flex justify-between gap-3 py-2 text-body-sm">
            <span className="min-w-0 break-all" dir="auto">
              {row.name}
            </span>
            <span className="tabular-nums">{money.format(row.cost)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
