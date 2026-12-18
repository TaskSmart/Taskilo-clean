import { Trans, useLingui } from "@lingui/react/macro";
import { MODEL_CREDIT_AMOUNTS } from "@rakazo/contracts";
import { formatBillingAmount } from "@rakazo/i18n/billing";
import { Badge, SectionHeading } from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AdminAiBilling() {
  const { i18n, t } = useLingui();
  const queries = useSpaceQueries();
  const billing = useQuery({
    ...queries.adminDashboard.aiBilling.queryOptions(),
    refetchOnWindowFocus: true,
  });
  if (billing.isPending) return <AdminSkeleton />;
  if (billing.isError)
    return <AdminRetry error={billing.error} retry={() => void billing.refetch()} />;
  const { billingConfigured, creditPurchasesEnabled, models } = billing.data;
  const rate = new Intl.NumberFormat(i18n.locale || "en", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 8,
  });
  return (
    <div className="space-y-4">
      <section aria-labelledby="admin-checkout" className="rounded-xl border bg-card p-4 sm:p-5">
        <SectionHeading id="admin-checkout" as="h2">
          <Trans>Customer checkout</Trans>
        </SectionHeading>
        <dl className="my-3 divide-y">
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-body">
              <Trans>Billing</Trans>
            </dt>
            <dd>
              <Badge variant={billingConfigured ? "secondary" : "outline"}>
                {billingConfigured ? <Trans>Configured</Trans> : <Trans>Not configured</Trans>}
              </Badge>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="text-body">
              <Trans>AI credit purchases</Trans>
            </dt>
            <dd>
              <Badge variant={creditPurchasesEnabled ? "secondary" : "outline"}>
                {creditPurchasesEnabled ? <Trans>Available</Trans> : <Trans>Unavailable</Trans>}
              </Badge>
            </dd>
          </div>
        </dl>
        {creditPurchasesEnabled ? (
          <div className="mb-4 space-y-2">
            <p className="text-body-sm text-muted-foreground">
              <Trans>Available for one-time top-ups or monthly credits.</Trans>
            </p>
            <ul aria-label={t`Purchase amounts`} className="flex flex-wrap gap-1.5">
              {MODEL_CREDIT_AMOUNTS.map((amount) => (
                <li key={amount}>
                  <Badge variant="outline">{formatBillingAmount(amount, "usd", i18n.locale)}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      <section aria-labelledby="admin-paid-models" className="rounded-xl border bg-card p-4 sm:p-5">
        <SectionHeading id="admin-paid-models" as="h2">
          <Trans>Hosted model catalog</Trans>
        </SectionHeading>
        {models.length ? (
          <>
            <p className="mt-1 text-body-sm text-muted-foreground">
              <Trans>
                USD per million tokens. Update these rates in the deployment configuration.
              </Trans>
            </p>
            <div className="mt-3">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <Trans>Model</Trans>
                    </TableHead>
                    <TableHead className="text-end">
                      <Trans>Input</Trans>
                    </TableHead>
                    <TableHead className="text-end">
                      <Trans>Output</Trans>
                    </TableHead>
                    <TableHead className="text-end">
                      <Trans>Cache read</Trans>
                    </TableHead>
                    <TableHead className="text-end">
                      <Trans>Cache write</Trans>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {models.map(({ provider, model, isDefault, connectionReady, ratePerMillion }) => (
                    <TableRow key={JSON.stringify([provider, model])}>
                      <TableCell className="min-w-36 whitespace-normal break-all">
                        <div className="flex flex-wrap items-center gap-2 font-medium">
                          {model}
                          {isDefault ? (
                            <Badge variant="secondary">
                              <Trans>Default</Trans>
                            </Badge>
                          ) : null}
                        </div>
                        <div className="text-label text-muted-foreground">{provider}</div>
                        {!connectionReady ? (
                          <span className="text-label text-muted-foreground">
                            <Trans>Connection unavailable</Trans>
                          </span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {rate.format(ratePerMillion.input)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {rate.format(ratePerMillion.output)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {rate.format(ratePerMillion.cacheRead)}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {rate.format(ratePerMillion.cacheWrite)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        ) : (
          <p className="mt-1 text-body-sm text-muted-foreground">
            <Trans>No custom hosted catalog is configured.</Trans>
          </p>
        )}
      </section>
    </div>
  );
}
