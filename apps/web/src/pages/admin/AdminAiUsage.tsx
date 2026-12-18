import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { DashboardAiUsage } from "@rakazo/contracts";
import { SectionHeading } from "@rakazo/ui-web";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rakazo/ui-web/components/ui/table";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

type Source = DashboardAiUsage["modelSources"][number]["source"];
const SOURCE_ORDER: readonly Source[] = [
  "taskilo",
  "customer",
  "credits",
  "operations",
  "unattributed",
];

export function AdminAiUsage({
  usage,
  acrossAccounts = false,
}: {
  usage: DashboardAiUsage;
  acrossAccounts?: boolean;
}) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "en";
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const sources: Record<Source, string> = {
    taskilo: t`Taskilo provided`,
    customer: t`Customer connections`,
    credits: t`Taskilo credits`,
    operations: t`Taskilo operations`,
    unattributed: t`Source unrecorded`,
  };
  const operations = {
    live: t`Live voice`,
    synthesize: t`Speech generation`,
    transcribe: t`Transcription`,
  };
  const units = { characters: t`characters`, seconds: t`seconds`, tokens: t`tokens` };
  const accountCount = (accounts: number) =>
    acrossAccounts ? t`${plural(accounts, { one: "# account", other: "# accounts" })}` : "";
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      <section className="min-w-0 rounded-xl border bg-card p-4">
        <SectionHeading as="h2">
          <Trans>Model usage</Trans>
        </SectionHeading>
        {usage.modelSources.length ? (
          <div className="mt-2 divide-y">
            {SOURCE_ORDER.map((source) => {
              const totals = usage.modelSources.find((row) => row.source === source);
              if (!totals) return null;
              return (
                <UsageSource
                  key={source}
                  label={sources[source]}
                  accounts={accountCount(totals.accounts)}
                  summary={t`${plural(totals.calls, { one: "# call", other: "# calls" })}`}
                >
                  <UsageTable label={t`Model`} count={t`Calls`} quantity={t`Tokens per call`}>
                    {usage.models
                      .filter((row) => row.source === source)
                      .map((row) => (
                        <TableRow key={JSON.stringify([row.provider, row.model])}>
                          <UsageName name={row.model} provider={row.provider} />
                          <TableCell className="text-end tabular-nums">
                            {number.format(row.calls)}
                          </TableCell>
                          <UsageAverage
                            measured={row.measuredCalls}
                            calls={row.calls}
                            average={number.format(row.reportedTokens / row.measuredCalls)}
                          />
                        </TableRow>
                      ))}
                  </UsageTable>
                </UsageSource>
              );
            })}
          </div>
        ) : (
          <p className="mt-2 text-body-sm text-muted-foreground">
            <Trans>No recorded model usage.</Trans>
          </p>
        )}
      </section>
      <section className="min-w-0 rounded-xl border bg-card p-4">
        <SectionHeading as="h2">
          <Trans>Voice usage</Trans>
        </SectionHeading>
        {usage.voiceSources.length ? (
          <div className="mt-2 divide-y">
            {usage.voiceSources.map(({ source, calls, accounts }) => (
              <UsageSource
                key={source}
                label={sources[source]}
                accounts={accountCount(accounts)}
                summary={t`${plural(calls, { one: "# request", other: "# requests" })}`}
              >
                <UsageTable
                  label={t`Voice service`}
                  count={t`Requests`}
                  quantity={t`Usage per request`}
                >
                  {usage.voice
                    .filter((row) => row.source === source)
                    .map((row) => (
                      <TableRow
                        key={JSON.stringify([row.provider, row.model, row.operation, row.unit])}
                      >
                        <UsageName
                          name={operations[row.operation]}
                          provider={row.model ? `${row.provider} (${row.model})` : row.provider}
                        />
                        <TableCell className="text-end tabular-nums">
                          {number.format(row.calls)}
                        </TableCell>
                        <UsageAverage
                          measured={row.measuredCalls}
                          calls={row.calls}
                          average={[
                            number.format(row.reportedUnits / row.measuredCalls),
                            row.unit && units[row.unit],
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        />
                      </TableRow>
                    ))}
                </UsageTable>
              </UsageSource>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-body-sm text-muted-foreground">
            <Trans>No recorded voice usage.</Trans>
          </p>
        )}
      </section>
    </div>
  );
}

function UsageSource({
  label,
  accounts,
  summary,
  children,
}: {
  label: string;
  accounts: string;
  summary: string;
  children: ReactNode;
}) {
  return (
    <details className="group py-2">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm text-body-sm focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 group-open:rotate-90" />
        <span className="font-medium">{label}</span>
        <span className="ms-auto flex flex-wrap justify-end gap-x-3 text-end tabular-nums text-muted-foreground">
          <span>{summary}</span>
          {accounts ? <span>{accounts}</span> : null}
        </span>
      </summary>
      <div className="ms-1 mt-2">{children}</div>
    </details>
  );
}

function UsageTable({
  label,
  count,
  quantity,
  children,
}: {
  label: string;
  count: string;
  quantity: string;
  children: ReactNode;
}) {
  return (
    <Table className="whitespace-normal">
      <TableHeader>
        <TableRow>
          <TableHead>{label}</TableHead>
          <TableHead className="text-end">{count}</TableHead>
          <TableHead className="text-end">{quantity}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </Table>
  );
}

function UsageName({ name, provider }: { name: string; provider: string }) {
  return (
    <TableCell className="whitespace-normal break-words">
      <div className="font-medium">{name}</div>
      <div className="text-label text-muted-foreground">{provider}</div>
    </TableCell>
  );
}

function UsageAverage({
  measured,
  calls,
  average,
}: {
  measured: number;
  calls: number;
  average: string;
}) {
  const { i18n } = useLingui();
  const number = new Intl.NumberFormat(i18n.locale || "en");
  return (
    <TableCell className="text-end tabular-nums">
      {measured ? average : <Trans>Unreported</Trans>}
      {measured > 0 && measured < calls ? (
        <div className="text-label text-muted-foreground">
          <Trans>
            {number.format(measured)} of {number.format(calls)} measured
          </Trans>
        </div>
      ) : null}
    </TableCell>
  );
}
