import { Trans, useLingui } from "@lingui/react/macro";
import type { HistoryEntry, HistoryFilter, InventoryFilter } from "@rakazo/contracts";
import { Button, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useSpaceQueries } from "../../lib/query/query";
import { AdminRetry, AdminSkeleton } from "./admin-states";

type Cursor = NonNullable<HistoryFilter["cursor"]>;
function usePages() {
  const [query, setQuery] = useState("");
  const [pages, setPages] = useState<Cursor[]>([]);
  return {
    query,
    cursor: pages.at(-1),
    pages,
    reset: () => setPages([]),
    search: (value: string) => {
      setQuery(value);
      setPages([]);
    },
    previous: () => setPages(pages.slice(0, -1)),
    next: (cursor: Cursor) => setPages([...pages, cursor]),
  };
}
function SearchRecords({
  label,
  search,
  refresh,
  loading,
  children,
}: {
  label: string;
  search: (q: string) => void;
  refresh: () => void;
  loading: boolean;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 ">
      {children}
      <form
        className="flex min-w-0 flex-1 basis-56 gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          search(text.trim());
        }}
      >
        <Input
          type="search"
          aria-label={label}
          placeholder={label}
          maxLength={160}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (!e.target.value) search("");
          }}
        />
        <Button type="submit" variant="outline" size="icon" aria-label={t`Search`}>
          <Search />
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={loading}
          aria-label={t`Refresh`}
          onClick={refresh}
        >
          <RefreshCw />
        </Button>
      </form>
    </div>
  );
}
function Records({
  pages,
  next,
  children,
}: {
  pages: ReturnType<typeof usePages>;
  next: Cursor | null;
  children: ReactNode[];
}) {
  const { t } = useLingui();
  return (
    <div className="divide-y rounded-xl border bg-card">
      {children.length ? (
        <ul className="divide-y">{children}</ul>
      ) : (
        <p className="px-4 py-10 text-center text-body text-muted-foreground">
          <Trans>No matching records</Trans>
        </p>
      )}
      {pages.pages.length || next ? (
        <div className="flex items-center justify-end gap-2 p-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Previous page`}
            disabled={!pages.pages.length}
            onClick={pages.previous}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Next page`}
            disabled={!next}
            onClick={() => next && pages.next(next)}
          >
            <ChevronRight />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function HistoryRow({ row }: { row: HistoryEntry }) {
  const { t, i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium", timeStyle: "medium" });
  const events: Record<string, string> = {
    "audit_log.exported": t`Audit log exported`,
    "billing.invoice.refund_requested": t`Refund requested`,
    "billing.invoice.refund_result": t`Refund processed`,
    "billing.subscriptions.cancel_requested": t`Cancellation requested`,
    "billing.subscriptions.canceled": t`Subscriptions cancelled`,
    "organization.created": t`Organization created`,
    "organization.deleted": t`Organization deleted`,
    "organization.invitation.cancelled": t`Invitation cancelled`,
    "organization.invitation.created": t`Invitation created`,
    "organization.member.joined": t`Organization member joined`,
    "organization.member.removed": t`Organization member removed`,
    "organization.member.role_changed": t`Member role changed`,
    "organization.renamed": t`Organization renamed`,
    "space.created": t`Space created`,
    "space.deleted": t`Space deleted`,
    "space.member.added": t`Space member added`,
    "space.renamed": t`Space renamed`,
    "tool.call": t`Tool called`,
    "adminDashboard.accountAction": t`Account access changed`,
    "adminDashboard.accountAction.suspend": t`Suspended another account`,
    "adminDashboard.accountAction.reactivate": t`Reactivated another account`,
    "adminDashboard.accountAction.revoke": t`Revoked a session for another account`,
    "adminDashboard.accountAction.revokeAll": t`Revoked all sessions for another account`,
    "adminDashboard.accountAction.resetPassword": t`Requested a password reset for another account`,
    "adminDashboard.addAdministrator": t`Dashboard access granted or changed`,
    "adminDashboard.removeAdministrator": t`Dashboard access revoked`,
    "adminDashboard.updateModelSettings": t`Model settings changed`,
    "adminDashboard.updateSignupPolicy": t`Sign-up policy changed`,
    "adminDashboard.saveConnector": t`Integration settings changed`,
    "auth.sign_in": t`Signed in`,
    "auth.sign_in.failed": t`Sign-in failed`,
    "auth.sign_up": t`Signed up`,
    "auth.sign_up.failed": t`Sign-up failed`,
    "auth.sign_out": t`Signed out`,
    "auth.session.revoked": t`Session revoked`,
    "auth.password.changed": t`Password changed`,
    "auth.passkey.added": t`Passkey added`,
    "auth.passkey.changed": t`Passkey changed`,
    "auth.passkey.removed": t`Passkey removed`,
    "auth.account.delete_requested": t`Account deletion requested`,
    "auth.account.deleted": t`Account deleted`,
    "auth.account.deactivated": t`Account deactivated`,
    "auth.account.reactivated": t`Account reactivated`,
    "auth.identity.confirmed": t`Identity confirmed`,
    "credential.created": t`Credential added`,
    "credential.changed": t`Credential changed`,
    "credential.deleted": t`Credential deleted`,
    "credential.revealed": t`Credential revealed`,
    "device.paired": t`Device paired`,
    "device.tied": t`Device linked`,
    "device.revoked": t`Device revoked`,
    "deployment.settings.changed": t`Deployment settings changed`,
    "approval.decided": t`Approval decided`,
    "approval.policy.changed": t`Approval policy changed`,
    "space.invite.created": t`Space invite created`,
    "space.invites.cancelled": t`Space invites cancelled`,
    "space.member.joined": t`Space member joined`,
    "space.member.removed": t`Space member removed`,
    "space.member.left": t`Space member left`,
    "organization.invitation.sent": t`Organization invitation sent`,
    "egress.refused": t`Outbound request refused`,
    "rate_limit.hit": t`Rate limit reached`,
    session: t`Session started`,
    audit: t`Organization activity`,
  };
  const methods = {
    password: t`Password`,
    code: t`Email code`,
    passkey: t`Passkey`,
    federated: t`Single sign-on`,
  };
  const devices = { web: t`Browser`, desktop: t`Desktop`, ios: "iOS", android: "Android" };
  const outcomes = { success: t`Succeeded`, failure: t`Failed`, denied: t`Denied` };
  const details = [
    row.provider || (row.method && methods[row.method]),
    row.device && devices[row.device],
    row.network,
    row.outcome && outcomes[row.outcome],
  ].filter(Boolean);
  const failed =
    row.event.endsWith(".failed") || row.outcome === "failure" || row.outcome === "denied";
  return (
    <li className="grid gap-1 px-4 py-3 text-body sm:grid-cols-[1fr_auto] sm:gap-4">
      <div className="min-w-0">
        <p className="break-all font-medium">{row.account ?? t`Unattributed`}</p>
        <p className="flex flex-wrap gap-x-3 text-body-sm text-muted-foreground">
          <span className={failed ? "text-destructive" : "text-foreground"}>
            {events[row.event] ?? t`Security event`}
          </span>
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
        </p>
      </div>
      <div className="text-body-sm text-muted-foreground tabular-nums sm:text-end">
        <time dateTime={row.at}>{time.format(new Date(row.at))}</time>
        {row.lastRequestAt ? (
          <p>
            <Trans>Last request {time.format(new Date(row.lastRequestAt))}</Trans>
          </p>
        ) : null}
        {row.expiresAt ? (
          <p>
            <Trans>Expires {time.format(new Date(row.expiresAt))}</Trans>
          </p>
        ) : null}
      </div>
    </li>
  );
}

export function AdminHistory() {
  const { t } = useLingui();
  const pages = usePages();
  const location = useLocation();
  const navigate = useNavigate();
  const userId = typeof location.state?.userId === "string" ? location.state.userId : undefined;
  const [view, setView] = useState<HistoryFilter["view"]>("logins");
  const [platform, setPlatform] = useState<HistoryFilter["platform"]>();
  const [days, setDays] = useState<HistoryFilter["days"]>(7);
  const queries = useSpaceQueries();
  const result = useQuery({
    ...queries.adminDashboard.history.queryOptions({
      input: { view, userId, platform, days, query: pages.query, cursor: pages.cursor },
    }),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  return (
    <div className="space-y-4">
      {userId ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            pages.reset();
            navigate("/admin?section=security", { replace: true });
          }}
        >
          <Trans>Show all accounts</Trans>
        </Button>
      ) : null}
      <SearchRecords
        label={t`Search name or email`}
        loading={result.isFetching}
        refresh={() => void result.refetch()}
        search={(q) => {
          if (userId) navigate("/admin?section=security", { replace: true });
          pages.search(q);
        }}
      >
        <OptionSelect
          className="md:w-52"
          aria-label={t`Records`}
          value={view}
          onValueChange={(v) => {
            setView(v as HistoryFilter["view"]);
            pages.reset();
          }}
          options={[
            { value: "logins", label: t`Sign-in history` },
            { value: "failed", label: t`Failed sign-ins` },
            { value: "sessions", label: t`Unexpired sessions` },
            { value: "security", label: t`Security events` },
            { value: "audit", label: t`Audit log` },
          ]}
        />
        <OptionSelect
          className="md:w-40"
          aria-label={t`Platform`}
          value={platform ?? "all"}
          onValueChange={(v) => {
            setPlatform(v === "all" ? undefined : (v as HistoryFilter["platform"]));
            pages.reset();
          }}
          options={[
            { value: "all", label: t`All platforms` },
            { value: "web", label: t`Browser` },
            { value: "desktop", label: t`Desktop` },
            { value: "ios", label: "iOS" },
            { value: "android", label: "Android" },
            { value: "unknown", label: t`Unknown platform` },
          ]}
        />
        {view !== "sessions" ? (
          <OptionSelect
            className="md:w-32"
            aria-label={t`Time range`}
            value={String(days)}
            onValueChange={(v) => {
              setDays(Number(v) as HistoryFilter["days"]);
              pages.reset();
            }}
            options={[
              { value: "1", label: t`24 hours` },
              { value: "7", label: t`7 days` },
              { value: "30", label: t`30 days` },
              { value: "90", label: t`90 days` },
            ]}
          />
        ) : null}
      </SearchRecords>
      {result.isPending ? (
        <AdminSkeleton />
      ) : result.isError ? (
        <AdminRetry error={result.error} retry={() => void result.refetch()} />
      ) : (
        <Records pages={pages} next={result.data.nextCursor}>
          {result.data.rows.map((row, i) => (
            <HistoryRow key={[row.at, row.event, i].join("-")} row={row} />
          ))}
        </Records>
      )}
    </div>
  );
}

export function AdminInventory() {
  const { t, i18n } = useLingui();
  const pages = usePages();
  const [view, setView] = useState<InventoryFilter["view"]>("organizations");
  const queries = useSpaceQueries();
  const result = useQuery({
    ...queries.adminDashboard.inventory.queryOptions({
      input: { view, query: pages.query, cursor: pages.cursor },
    }),
    refetchOnWindowFocus: true,
    gcTime: 0,
  });
  const date = new Intl.DateTimeFormat(i18n.locale, { dateStyle: "medium" });
  const units = { organizations: t`Spaces`, spaces: t`Active bots`, bots: t`Runs` };
  return (
    <div className="space-y-4">
      <SearchRecords
        label={t`Search by name`}
        loading={result.isFetching}
        refresh={() => void result.refetch()}
        search={pages.search}
      >
        <OptionSelect
          className="md:w-52"
          aria-label={t`Directory`}
          value={view}
          onValueChange={(v) => {
            setView(v as InventoryFilter["view"]);
            pages.reset();
          }}
          options={[
            { value: "organizations", label: t`Organizations` },
            { value: "spaces", label: t`Spaces` },
            { value: "bots", label: t`Active bots` },
          ]}
        />
      </SearchRecords>
      {result.isPending ? (
        <AdminSkeleton />
      ) : result.isError ? (
        <AdminRetry error={result.error} retry={() => void result.refetch()} />
      ) : (
        <Records pages={pages} next={result.data.nextCursor}>
          {result.data.rows.map((r, i) => (
            <li
              key={[r.createdAt, r.name, i].join("-")}
              className="grid gap-1 px-4 py-3 text-body sm:grid-cols-[1fr_auto]"
            >
              <div className="min-w-0 break-words">
                <p className="font-medium">{r.name}</p>
                <p className="text-body-sm text-muted-foreground">
                  {r.parent ? <span className="me-3">{r.parent}</span> : null}
                  <time dateTime={r.createdAt}>{date.format(new Date(r.createdAt))}</time>
                </p>
              </div>
              <p className="self-center text-body-sm tabular-nums">
                {r.members !== null ? (
                  <span className="me-3">
                    <Trans>Members</Trans> {r.members}
                  </span>
                ) : null}
                {units[view]} {r.children}
              </p>
            </li>
          ))}
        </Records>
      )}
    </div>
  );
}
