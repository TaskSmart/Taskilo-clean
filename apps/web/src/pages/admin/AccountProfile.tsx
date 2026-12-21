import { Trans, useLingui } from "@lingui/react/macro";
import type { DashboardAction } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  SectionHeading,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AccountProfile({ userId, name }: { userId: string; name: string }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button variant="outline" size="sm" aria-label={t`View profile for ${name}`} />}
      >
        <Trans>Profile</Trans>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle className="break-all">{name}</DialogTitle>
        <DialogDescription>
          <Trans>Account and access</Trans>
        </DialogDescription>
        {open ? <ProfileBody userId={userId} /> : null}
      </DialogContent>
    </Dialog>
  );
}
function ProfileBody({ userId }: { userId: string }) {
  const queries = useSpaceQueries();
  const { t, i18n } = useLingui();
  const [confirm, setConfirm] = useState<DashboardAction | null>(null);
  const profile = useQuery({
    ...queries.adminDashboard.profile.queryOptions({ input: { userId } }),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const save = useSave({
    save: (input: DashboardAction, rpc) => rpc.adminDashboard.accountAction(input),
    stale: [
      queries.adminDashboard.profile.key(),
      queries.adminDashboard.accounts.key(),
      queries.adminDashboard.history.key(),
      queries.adminDashboard.accessSummary.key(),
      queries.adminDashboard.overview.key(),
    ],
    onSaved: (_, input) => {
      setConfirm(null);
      toast.success(
        input.action === "resetPassword" ? t`Password reset requested` : t`Account access updated`,
      );
    },
  });
  if (profile.isPending) return <AdminSkeleton />;
  if (profile.isError)
    return <AdminRetry error={profile.error} retry={() => void profile.refetch()} />;
  const data = profile.data;
  const date = (at: string) =>
    new Date(at).toLocaleString(i18n.locale, { dateStyle: "medium", timeStyle: "short" });
  const labels = {
    suspend: t`Suspend account`,
    reactivate: t`Reactivate account`,
    resetPassword: t`Send reset email`,
    revoke: t`Revoke session`,
    revokeAll: t`Revoke all sessions`,
  };
  const warnings = {
    suspend: t`This signs the user out, disconnects paired devices and calendars, and stops running tasks. Space memberships are kept.`,
    reactivate: t`This restores sign-in access. The user must sign in again.`,
    resetPassword: t`Send a password reset link to the verified account email?`,
    revoke: t`Sign out the selected session?`,
    revokeAll: t`Sign out all sessions on this account?`,
  };
  const devices = { web: t`Browser`, desktop: t`Desktop`, ios: "iOS", android: "Android" };
  const selected =
    confirm?.action === "revoke"
      ? data.sessions.rows.find((s) => s.sessionRef === confirm.sessionRef)
      : null;
  if (confirm)
    return (
      <div className="space-y-4">
        <SectionHeading as="h3">{labels[confirm.action]}</SectionHeading>
        <p className="text-body">{warnings[confirm.action]}</p>
        {selected ? (
          <p className="text-body-sm">
            {selected.device ? devices[selected.device] : t`Unknown device`}, {date(selected.at)}
          </p>
        ) : null}
        {save.error ? (
          <p role="alert" className="text-destructive text-body-sm">
            <Trans>Could not update access. Check the account and try again.</Trans>
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={save.pending} onClick={() => setConfirm(null)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            variant={
              confirm.action === "reactivate" || confirm.action === "resetPassword"
                ? "default"
                : "destructive"
            }
            disabled={save.pending || (confirm.action === "revoke" && !selected)}
            onClick={() => save.run(confirm)}
          >
            {labels[confirm.action]}
          </Button>
        </div>
      </div>
    );
  const actions = (action: "reactivate" | "suspend" | "revokeAll" | "resetPassword") => (
    <Button variant="outline" size="sm" onClick={() => setConfirm({ userId, action })}>
      {labels[action]}
    </Button>
  );
  const rows = [
    [t`Status`, data.suspended ? t`Suspended` : data.verified ? t`Verified` : t`Unverified`],
    [t`Registered`, date(data.createdAt)],
    [t`Last sign-in`, data.lastLogin ? date(data.lastLogin) : t`No recorded sign-in`],
    [
      t`Sign-in methods`,
      data.methods
        .map((m) => (m === "credential" ? t`Password` : m === "passkey" ? t`Passkey` : m))
        .join(", ") || t`Unknown`,
    ],
    [t`Bots`, String(data.bots)],
  ];
  return (
    <div className="space-y-4 text-body-sm">
      <dl className="divide-y">
        {rows.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {data.memberships.length ? (
        <div>
          <SectionHeading as="h3">
            <Trans>Organizations and Spaces</Trans>
          </SectionHeading>
          {data.memberships.map((m, i) => (
            <div key={m.organization + i} className="break-words py-1.5">
              {[m.organization, m.role, m.subscription].filter(Boolean).join(", ")}
              <div className="text-muted-foreground">{m.spaces.join(", ")}</div>
            </div>
          ))}
        </div>
      ) : null}
      <div>
        <SectionHeading as="h3">
          <Trans>Sessions</Trans>
        </SectionHeading>
        {data.sessions.rows.length === 0 ? (
          <p className="mt-2 text-muted-foreground">
            <Trans>No active sessions</Trans>
          </p>
        ) : null}
        {data.sessions.rows.map(({ device, at, network, sessionRef }) => (
          <div key={sessionRef} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>
              {device ? devices[device] : t`Unknown device`} {network}
              <span className="block text-muted-foreground">{date(at)}</span>
            </span>
            {data.canManage && sessionRef ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirm({ userId, action: "revoke", sessionRef })}
              >
                {labels.revoke}
              </Button>
            ) : null}
          </div>
        ))}
        {data.sessions.nextCursor ? (
          <p>
            <Trans>Showing the latest 25 sessions.</Trans>
          </p>
        ) : null}
      </div>
      {data.canManage ? (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {data.canReset ? actions("resetPassword") : null}
          {data.sessions.rows.length ? actions("revokeAll") : null}
          {data.directoryManaged ? (
            <span>
              <Trans>Directory-managed account</Trans>
            </span>
          ) : (
            actions(data.suspended ? "reactivate" : "suspend")
          )}
        </div>
      ) : (
        <p className="text-muted-foreground">
          <Trans>Administrator account protected</Trans>
        </p>
      )}
    </div>
  );
}
