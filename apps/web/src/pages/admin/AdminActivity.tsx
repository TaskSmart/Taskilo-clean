import { Trans, useLingui } from "@lingui/react/macro";
import type { DashboardActivity } from "@rakazo/contracts";
import { Button, Card, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useSpaceQueries } from "../../lib/query/query";
import { AdminAiUsage } from "./AdminAiUsage";
import { AdminRunActivity } from "./AdminRunActivity";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AdminActivity() {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const activity = useQuery({
    ...queries.adminDashboard.activity.queryOptions(),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });
  if (activity.isPending) return <AdminSkeleton />;
  if (activity.isError)
    return <AdminRetry error={activity.error} retry={() => void activity.refetch()} />;
  const report = activity.data;
  const number = new Intl.NumberFormat(i18n.locale || "en");
  const stats = [
    { label: t`New accounts`, value: report.signups },
    { label: t`Verified sign-ups`, value: report.verifiedSignups },
    { label: t`Model users`, value: report.modelUsers },
    { label: t`Model calls`, value: report.modelCalls },
  ];
  const days = report.dailySignups.length;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-body-sm text-muted-foreground">
          <Trans>Last {days} days (UTC)</Trans>
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={activity.isFetching}
          onClick={() => void activity.refetch()}
        >
          <RefreshCw aria-hidden="true" />
          <Trans>Refresh</Trans>
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(({ label, value }) => (
          <Card key={label} className="gap-2 p-4">
            <dt className="text-body-sm text-muted-foreground">{label}</dt>
            <dd className="text-heading2 font-medium tabular-nums">{number.format(value)}</dd>
          </Card>
        ))}
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <section className="min-w-0 rounded-xl border bg-card p-4 lg:col-span-2 sm:p-5">
          <SectionHeading as="h2">
            <Trans>Daily sign-ups</Trans>
          </SectionHeading>
          <SignupTrend days={report.dailySignups} total={report.signups} />
        </section>
        <section className="rounded-xl border bg-card p-4 sm:p-5">
          <SectionHeading as="h2">
            <Trans>Sign-up platforms</Trans>
          </SectionHeading>
          <SignupPlatforms platforms={report.signupPlatforms} />
        </section>
      </div>
      <AdminAiUsage usage={report.usage} acrossAccounts />
      <section className="rounded-xl border bg-card p-4 sm:p-5">
        <SectionHeading as="h2">
          <Trans>Started runs</Trans>
        </SectionHeading>
        <div className="mt-2">
          <AdminRunActivity runs={report.runs} />
        </div>
      </section>
    </div>
  );
}

function SignupTrend({ days, total }: { days: DashboardActivity["dailySignups"]; total: number }) {
  const { t, i18n } = useLingui();
  const first = days[0];
  const last = days.at(-1);
  if (!total || !first || !last)
    return (
      <p className="mt-3 text-body-sm text-muted-foreground">
        <Trans>No sign-ups in this period.</Trans>
      </p>
    );
  const number = new Intl.NumberFormat(i18n.locale || "en");
  const date = new Intl.DateTimeFormat(i18n.locale || "en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const label = (day: string) => date.format(new Date(day));
  const max = Math.max(...days.map(({ signups }) => signups));
  return (
    <>
      <div aria-hidden="true" className="mt-4">
        <div className="flex h-28 items-end gap-0.5 border-b sm:gap-1">
          {days.map(({ date: day, signups }) => (
            <div
              key={day}
              title={t`${number.format(signups)} sign-ups on ${label(day)}`}
              className="flex-1 rounded-t-sm bg-foreground/75"
              style={{ height: signups ? `${(signups / max) * 100}%` : 0 }}
            />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-label text-muted-foreground">
          <span>{label(first.date)}</span>
          <span>{label(last.date)}</span>
        </div>
      </div>
      <details className="mt-3 border-t pt-3">
        <summary className="w-fit cursor-pointer rounded-sm text-body-sm font-medium focus-visible:ring-2 focus-visible:ring-ring">
          <Trans>Daily totals</Trans>
        </summary>
        <dl className="mt-2 max-h-52 divide-y overflow-y-auto">
          {days.map(({ date: day, signups }) => (
            <div key={day} className="flex justify-between gap-3 py-1.5 text-body-sm">
              <dt>
                <time dateTime={day}>{label(day)}</time>
              </dt>
              <dd className="tabular-nums">{number.format(signups)}</dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  );
}

function SignupPlatforms({ platforms }: { platforms: DashboardActivity["signupPlatforms"] }) {
  const { t, i18n } = useLingui();
  if (!platforms.length)
    return (
      <p className="mt-3 text-body-sm text-muted-foreground">
        <Trans>No platform data for this period.</Trans>
      </p>
    );
  const number = new Intl.NumberFormat(i18n.locale || "en");
  const labels = { web: t`Web`, desktop: t`Desktop`, ios: "iOS", android: "Android" };
  return (
    <dl className="mt-2 divide-y">
      {platforms.map(({ platform, signups }) => (
        <div key={platform ?? "unknown"} className="flex justify-between gap-3 py-2 text-body">
          <dt>{platform ? labels[platform] : <Trans>Unknown</Trans>}</dt>
          <dd className="tabular-nums">{number.format(signups)}</dd>
        </div>
      ))}
    </dl>
  );
}
