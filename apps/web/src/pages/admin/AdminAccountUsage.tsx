import { Trans, useLingui } from "@lingui/react/macro";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  SectionHeading,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSpaceQueries } from "../../lib/query/query";
import { AdminAiUsage } from "./AdminAiUsage";
import { AdminRunActivity } from "./AdminRunActivity";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AdminAccountUsage({ userId, name }: { userId: string; name: string }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="outline" size="sm" aria-label={t`View usage for ${name}`} />}
      >
        <Trans>Usage</Trans>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogTitle className="break-words">
          <Trans>Usage for {name}</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>Activity across Spaces in the last 30 days (UTC).</Trans>
        </DialogDescription>
        {open ? <UsageReport userId={userId} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function UsageReport({ userId }: { userId: string }) {
  const queries = useSpaceQueries();
  const usage = useQuery({
    ...queries.adminDashboard.accountUsage.queryOptions({ input: { userId } }),
    refetchOnWindowFocus: true,
  });
  if (usage.isPending) return <AdminSkeleton />;
  if (usage.isError) return <AdminRetry error={usage.error} retry={() => void usage.refetch()} />;
  const { usage: report, runs } = usage.data;
  const hasRuns = Object.values(runs).some((count) => count > 0);
  if (!report.modelSources.length && !report.voiceSources.length && !hasRuns)
    return (
      <p role="status" className="text-body-sm text-muted-foreground">
        <Trans>No recorded usage in this period.</Trans>
      </p>
    );
  return (
    <div className="min-w-0 space-y-3">
      <AdminAiUsage usage={report} />
      {hasRuns ? (
        <section>
          <SectionHeading as="h2">
            <Trans>Started runs</Trans>
          </SectionHeading>
          <AdminRunActivity runs={runs} />
        </section>
      ) : null}
    </div>
  );
}
