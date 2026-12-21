import { Trans, useLingui } from "@lingui/react/macro";
import type { DeploymentAccountsInput } from "@rakazo/contracts";
import { parseAllowlist } from "@rakazo/core";
import { formatBillingDate } from "@rakazo/i18n/billing";
import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  SectionHeading,
  Switch,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorNotice } from "../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { AccountProfile } from "./AccountProfile";
import { AdminAccountUsage } from "./AdminAccountUsage";
import { AdminRetry, AdminSkeleton } from "./admin-states";
import { DashboardAdministrators } from "./DashboardAdministrators";

type SignupDraft = { enabled: boolean; allowlist: string };
type AccountCursor = NonNullable<DeploymentAccountsInput["cursor"]>;

export function AdminPeople({
  manage,
  canManageAdmins,
  security,
}: {
  security: boolean;
  manage: boolean;
  canManageAdmins: boolean;
}) {
  if (!manage) return <AccountDirectory security={false} />;
  return (
    <div className="grid items-start gap-4">
      <AccountDirectory security={security} />
      <div className="grid gap-4">
        <details className="rounded-xl border bg-card">
          <summary className="cursor-pointer px-4 py-3 font-medium sm:px-5">
            <Trans>Sign-up policy</Trans>
          </summary>
          <SignupPolicy />
        </details>
        {canManageAdmins ? <DashboardAdministrators /> : null}
      </div>
    </div>
  );
}

function SignupPolicy() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const policy = useQuery({
    ...queries.adminDashboard.signupPolicy.queryOptions(),
    refetchOnWindowFocus: true,
  });
  const [draft, setDraft] = useState<SignupDraft | null>(null);
  const save = useSave({
    save: ({ enabled, allowlist }: SignupDraft, rpc) =>
      rpc.adminDashboard.updateSignupPolicy({
        signupsEnabled: enabled,
        signupAllowlist: parseAllowlist(allowlist.replaceAll("\n", ",")),
      }),
    stale: [queries.adminDashboard.signupPolicy.key(), queries.adminDashboard.overview.key()],
    onSaved: () => {
      setDraft(null);
      toast.success(t`Sign-up policy saved.`);
    },
  });

  function edit(next: SignupDraft) {
    save.reset();
    setDraft(next);
  }

  const settings = policy.data;
  const saved = settings && {
    enabled: settings.signupsEnabled,
    allowlist: settings.signupAllowlist.join("\n"),
  };
  const shown = draft ?? saved;
  const changed = shown?.enabled !== saved?.enabled || shown?.allowlist !== saved?.allowlist;

  return (
    <section className="min-w-0 px-4 pb-4 sm:px-5 sm:pb-5">
      {shown ? (
        <form
          className="mt-4 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed) save.run(shown);
          }}
        >
          <FieldGroup className="gap-4">
            <Field orientation="horizontal" className="items-center justify-between">
              <FieldLabel htmlFor="admin-signups-enabled">
                <Trans>Allow public sign-ups</Trans>
              </FieldLabel>
              <Switch
                id="admin-signups-enabled"
                checked={shown.enabled}
                disabled={save.pending}
                onCheckedChange={(enabled) => edit({ ...shown, enabled })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="admin-signup-allowlist">
                <Trans>Allowed emails and domains</Trans>
              </FieldLabel>
              <Textarea
                id="admin-signup-allowlist"
                aria-describedby="admin-signup-allowlist-help"
                rows={4}
                value={shown.allowlist}
                disabled={save.pending}
                onChange={(event) => edit({ ...shown, allowlist: event.target.value })}
              />
              <FieldDescription id="admin-signup-allowlist-help">
                <Trans>
                  Enter an email address or a domain like @example.com on each line. Leave blank to
                  allow any email when sign-ups are open.
                </Trans>
              </FieldDescription>
            </Field>
          </FieldGroup>
          {save.error ? (
            <ErrorNotice error={errorDetails(save.error, t`Could not save the sign-up policy.`)} />
          ) : null}
          <Button type="submit" disabled={!changed || save.pending}>
            {save.pending ? <Trans>Saving…</Trans> : <Trans>Save changes</Trans>}
          </Button>
        </form>
      ) : policy.isError ? (
        <div className="mt-4">
          <AdminRetry error={policy.error} retry={() => void policy.refetch()} />
        </div>
      ) : (
        <AdminSkeleton />
      )}
    </section>
  );
}

function AccountDirectory({ security }: { security: boolean }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [history, setHistory] = useState<AccountCursor[]>([]);
  const directory = useQuery({
    ...queries.adminDashboard.accounts.queryOptions({
      input: { query: filter || undefined, cursor: history.at(-1) },
    }),
    refetchOnWindowFocus: true,
  });
  const accounts = directory.data?.accounts;
  const next = directory.data?.nextCursor;

  return (
    <section aria-labelledby="admin-accounts" className="min-w-0 rounded-xl border bg-card">
      <div className="space-y-3 p-4 sm:p-5">
        <SectionHeading id="admin-accounts" as="h2">
          <Trans>Account directory</Trans>
        </SectionHeading>
        <form
          aria-labelledby="admin-accounts"
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setFilter(search.trim());
            setHistory([]);
          }}
        >
          <Input
            aria-label={t`Search accounts`}
            placeholder={t`Name or email`}
            type="search"
            maxLength={160}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" aria-label={t`Search`}>
            <Search aria-hidden="true" />
          </Button>
        </form>
      </div>
      {directory.isPending ? (
        <AdminSkeleton />
      ) : directory.isError ? (
        <div className="px-4 pb-4 sm:px-5">
          <AdminRetry error={directory.error} retry={() => void directory.refetch()} />
        </div>
      ) : accounts?.length ? (
        <ul className="divide-y border-t">
          {accounts.map((account) => (
            <li
              key={account.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5"
            >
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                {account.name ? (
                  <p className="break-words text-body font-medium" dir="auto">
                    {account.name}
                  </p>
                ) : null}
                <p className="break-all text-body-sm text-muted-foreground" dir="ltr">
                  {account.email}
                </p>
              </div>
              <Badge
                variant={account.emailVerified && !account.deactivated ? "secondary" : "outline"}
              >
                {account.deactivated ? (
                  <Trans>Deactivated</Trans>
                ) : account.emailVerified ? (
                  <Trans>Verified</Trans>
                ) : (
                  <Trans>Unverified</Trans>
                )}
              </Badge>
              <time
                dateTime={account.createdAt}
                className="text-label text-muted-foreground sm:w-24 sm:text-end"
              >
                {formatBillingDate(account.createdAt, i18n.locale || "en")}
              </time>
              {security ? (
                <Link
                  className="text-body-sm font-medium hover:underline"
                  state={{ userId: account.id }}
                  to="/admin?section=security"
                >
                  <Trans>Sign-in history</Trans>
                </Link>
              ) : null}
              {security ? (
                <AccountProfile userId={account.id} name={account.name || account.email} />
              ) : null}
              <AdminAccountUsage userId={account.id} name={account.name || account.email} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t px-4 py-6 text-body text-muted-foreground sm:px-5" role="status">
          {filter ? <Trans>No accounts match this search.</Trans> : <Trans>No accounts yet.</Trans>}
        </p>
      )}
      {history.length || next ? (
        <div className="flex justify-end gap-2 border-t px-4 py-3 sm:px-5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!history.length || directory.isPending}
            onClick={() => setHistory((previous) => previous.slice(0, -1))}
          >
            <ChevronLeft aria-hidden="true" />
            <Trans>Previous</Trans>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!next}
            onClick={() => {
              if (next) setHistory((previous) => [...previous, next]);
            }}
          >
            <Trans>Next</Trans>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
