import { Trans, useLingui } from "@lingui/react/macro";
import type { DashboardGrant } from "@rakazo/contracts";
import { Button, Field, FieldGroup, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNotice } from "../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function DashboardAdministrators() {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="min-w-0 rounded-xl border bg-card"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer px-4 py-3 font-medium sm:px-5">
        <Trans>Dashboard administrators</Trans>
      </summary>
      {open ? <AdministratorAccess /> : null}
    </details>
  );
}

function AdministratorAccess() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const administrators = useQuery(queries.adminDashboard.administrators.queryOptions());
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<DashboardGrant>("support");
  const labels: Record<DashboardGrant, string> = {
    support: t`Support`,
    finance: t`Finance`,
    operations: t`Operations`,
    admin: t`Administrator`,
  };
  const save = useSave({
    save: (change: { email: string; role: DashboardGrant } | { userId: string }, rpc) =>
      "email" in change
        ? rpc.adminDashboard.addAdministrator(change)
        : rpc.adminDashboard.removeAdministrator(change),
    stale: [queries.adminDashboard.administrators.key()],
    onSaved: (_, change) => {
      if ("email" in change) {
        setEmail("");
        setRole("support");
      }
    },
  });

  return (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      {administrators.data ? (
        <ul className="divide-y">
          {administrators.data.map(({ userId, email: address, role: assigned }) => (
            <li key={userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="break-all text-body-sm">
                {address}
                <span className="block text-muted-foreground">{labels[assigned]}</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={save.pending}
                aria-label={t`Revoke admin access for ${address}`}
                onClick={() => save.run({ userId })}
              >
                <Trans>Revoke</Trans>
              </Button>
            </li>
          ))}
        </ul>
      ) : administrators.isError ? (
        <AdminRetry error={administrators.error} retry={() => void administrators.refetch()} />
      ) : (
        <AdminSkeleton />
      )}
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.run({ email, role });
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="dashboard-admin-email">
              <Trans>Verified account email</Trans>
            </FieldLabel>
            <Input
              id="dashboard-admin-email"
              type="email"
              required
              disabled={save.pending}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="grant-role">
              <Trans>Access</Trans>
            </FieldLabel>
            <OptionSelect
              id="grant-role"
              value={role}
              disabled={save.pending}
              onValueChange={(value) => setRole(value as DashboardGrant)}
              options={Object.entries(labels).map(([value, label]) => ({ value, label }))}
            />
          </Field>
        </FieldGroup>
        {save.error ? (
          <ErrorNotice error={errorDetails(save.error, t`Could not update admin access.`)} />
        ) : null}
        <Button type="submit" size="sm" disabled={save.pending || !email.trim()}>
          <Trans>Save access</Trans>
        </Button>
      </form>
    </div>
  );
}
