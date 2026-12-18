import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { DeploymentOverview } from "@rakazo/contracts";
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  OptionSelect,
  SectionHeading,
  TASKILO_MARK_URL,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Bot,
  Boxes,
  CreditCard,
  Database,
  LayoutDashboard,
  Network,
  Plug,
  Server,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { authClient } from "../../lib/auth/auth";
import { followStream } from "../../lib/query/follow-stream";
import { queryClient, useSpaceQueries } from "../../lib/query/query";
import { spaceChanged } from "../../lib/query/space-changes";
import { DeploymentModelSettings } from "../model-settings/deployment-model-settings";
import { AdminActivity } from "./AdminActivity";
import { AdminAiBilling } from "./AdminAiBilling";
import { AdminConnectors } from "./AdminConnectors";
import { AdoptionReport, SpendReport } from "./AdminInsights";
import { AccessAlerts, AccessOverview, AdminFinance, AdminOperations } from "./AdminMetrics";
import { AdminPeople } from "./AdminPeople";
import { AdminHistory, AdminInventory } from "./AdminRecords";
import { AdminRetry, AdminSkeleton } from "./admin-states";

const servicesPath = "/admin?section=services";
const modelsPath = `${servicesPath}&service=models`;

export function AdminDashboardPage() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const me = useQuery({ ...queries.me.queryOptions(), refetchOnWindowFocus: true });
  const subscribe = queries.notifications.subscribe.call;
  const allowed = me.data?.canOpenAdminDashboard === true;
  useEffect(() => {
    if (!allowed) return;
    return followStream(
      (signal) => subscribe(undefined, { signal }),
      (frame) => {
        if (frame.type === "adminAccess" || frame.type === "adminPresence") {
          void queryClient.invalidateQueries({
            queryKey: queries.adminDashboard.presence.key(),
          });
          if (frame.type === "adminAccess") {
            void queryClient.invalidateQueries({
              queryKey: queries.adminDashboard.accessSummary.key(),
            });
            void queryClient.invalidateQueries({ queryKey: queries.adminDashboard.history.key() });
            void queryClient.invalidateQueries({ queryKey: queries.adminDashboard.profile.key() });
          }
        }
        if (frame.type === "preferences" || frame.type === "deploymentModel")
          void spaceChanged(frame.type);
      },
    );
  }, [allowed, subscribe, queries]);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requested = params.get("section");
  const role = me.data?.dashboardRole;
  const manage = role === "owner" || role === "admin";
  const security = role === "owner" && me.data?.isDeploymentOwner === true;
  const support = manage || role === "support";
  const sections = [
    { id: "overview", title: t`Overview`, icon: LayoutDashboard, to: "/admin" },
    { id: "activity", title: t`Activity`, icon: Activity, to: "/admin?section=activity" },
    { id: "people", title: t`People`, icon: UsersRound, to: "/admin?section=people" },
    {
      id: "inventory",
      title: t`Organizations & bots`,
      icon: Network,
      to: "/admin?section=inventory",
    },
    {
      id: "security",
      title: t`Sign-ins & security`,
      icon: ShieldCheck,
      to: "/admin?section=security",
    },
    { id: "billing", title: t`AI & billing`, icon: CreditCard, to: "/admin?section=billing" },
    { id: "services", title: t`Services`, icon: Server, to: "/admin?section=services" },
    { id: "operations", title: t`Infrastructure`, icon: Database, to: "/admin?section=operations" },
  ].filter(({ id }) => {
    if (id === "security") return security;
    if (id === "people" || id === "inventory") return support;
    if (id === "operations") return manage || role === "operations";
    if (id === "billing") return manage || role === "finance";
    return manage;
  });
  const section = sections.find(({ id }) => id === requested)?.id ?? sections[0]?.id;
  const showModels = section === "services" && params.get("service") === "models";
  const sectionTitle = showModels ? t`Models` : sections.find(({ id }) => id === section)?.title;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-4 sm:px-6">
        <img src={TASKILO_MARK_URL} alt="" className="size-6 shrink-0" />
        <span className="min-w-0 flex-1 font-medium">
          <Trans>Admin dashboard</Trans>
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void authClient.signOut({
              fetchOptions: {
                onError: () => {
                  toast.error(t`Could not sign out`);
                },
              },
            })
          }
        >
          <Trans>Sign out</Trans>
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {allowed ? (
          <nav
            aria-label={t`Administration`}
            className="flex shrink-0 overflow-x-auto gap-1 border-b bg-sidebar px-3 py-2 text-sidebar-foreground sm:px-4 md:w-60 md:flex-col md:overflow-y-auto md:border-e md:border-b-0 md:p-4"
          >
            <div className="w-full md:hidden">
              <OptionSelect
                aria-label={t`Administration`}
                value={section ?? ""}
                options={sections.map(({ title, id }) => ({ label: title, value: id }))}
                onValueChange={(value) =>
                  navigate(sections.find((s) => s.id === value)?.to ?? "/admin")
                }
              />
            </div>
            {sections.map(({ id, title, icon: Icon, to }) => (
              <Link
                key={id}
                to={to}
                aria-current={section === id ? "page" : undefined}
                className={buttonVariants({
                  variant: section === id ? "secondary" : "ghost",
                  className: "shrink-0 justify-start gap-2.5 max-md:hidden",
                })}
              >
                <Icon className="hidden sm:block" aria-hidden="true" />
                {title}
              </Link>
            ))}
          </nav>
        ) : null}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-5xl space-y-4 md:space-y-7 px-4 py-6 sm:px-8 sm:py-9 lg:px-10">
            {me.isPending ? (
              <AdminSkeleton />
            ) : me.isError ? (
              <AdminRetry error={me.error} retry={() => void me.refetch()} />
            ) : me.data.canOpenAdminDashboard ? (
              <>
                <h1 className="text-heading1 font-medium tracking-tight max-md:sr-only">
                  {sectionTitle}
                </h1>
                {security ? <AccessAlerts /> : null}
                {section === "activity" ? (
                  <>
                    <AdminActivity />
                    <AdoptionReport />
                  </>
                ) : null}
                {section === "people" ? (
                  <AdminPeople
                    security={security}
                    manage={manage}
                    canManageAdmins={me.data.canManageDashboardAdmins === true}
                  />
                ) : null}
                {section === "services" ? <AdminServices showModels={showModels} /> : null}
                {section === "billing" ? (
                  <>
                    <AdminFinance />
                    <SpendReport />
                    <AdminAiBilling />
                  </>
                ) : null}
                {section === "security" ? <AdminHistory /> : null}
                {section === "inventory" ? <AdminInventory /> : null}
                {section === "operations" ? <AdminOperations /> : null}
                {section === "overview" ? <AdminOverview security={security} /> : null}
              </>
            ) : (
              <div className="space-y-2">
                <h1 className="text-heading2 font-medium">
                  <Trans>Admin access required</Trans>
                </h1>
                <p className="text-body text-muted-foreground">
                  <Trans>Use the verified account configured for this dashboard.</Trans>
                </p>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

function AdminServices({ showModels }: { showModels: boolean }) {
  const { t } = useLingui();
  if (showModels)
    return (
      <div className="max-w-xl space-y-4">
        <Link to={servicesPath} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ArrowLeft aria-hidden="true" />
          <Trans>Back to Services</Trans>
        </Link>
        <DeploymentModelSettings admin />
      </div>
    );
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <AdminConnectors />
      <section
        aria-labelledby="admin-service-settings"
        className="rounded-xl border bg-card p-4 sm:p-5"
      >
        <SectionHeading id="admin-service-settings" as="h2">
          <Trans>Service settings</Trans>
        </SectionHeading>
        <div className="mt-2">
          <ActionRow icon={Bot} label={t`Models`} to={modelsPath} />
        </div>
      </section>
    </div>
  );
}

function AdminOverview({ security }: { security: boolean }) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const overview = useQuery({
    ...queries.adminDashboard.overview.queryOptions(),
    refetchOnWindowFocus: true,
  });
  if (overview.isPending) return <AdminSkeleton />;
  if (overview.isError)
    return <AdminRetry error={overview.error} retry={() => void overview.refetch()} />;
  const data = overview.data;
  const configured = data.providers.filter(({ configured }) => configured).length;
  const number = new Intl.NumberFormat(i18n.locale || "en");

  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-3 sm:gap-4">
        {[
          { title: t`Accounts`, value: data.accounts, icon: UsersRound },
          { title: t`Spaces`, value: data.spaces, icon: Boxes },
          { title: t`Active bots`, value: data.activeBots, icon: Bot },
        ].map(({ title, value, icon: Icon }) => (
          <Card key={title} className="flex-row items-center gap-3 p-4 sm:block sm:p-5">
            <dt className="flex min-w-0 flex-1 items-center gap-2 text-body text-muted-foreground">
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {title}
            </dt>
            <dd className="text-heading2 font-medium tabular-nums sm:mt-3">
              {number.format(value)}
            </dd>
          </Card>
        ))}
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section
          aria-labelledby="admin-deployment"
          className="rounded-xl border bg-card p-4 sm:p-5"
        >
          <SectionHeading id="admin-deployment" as="h2">
            <Trans>Deployment</Trans>
          </SectionHeading>
          <div className="mt-2 divide-y">
            <ActionRow
              icon={UsersRound}
              label={t`Public sign-ups`}
              to="/admin?section=people"
              detail={<SignupBadge data={data} />}
            />
            <ActionRow
              icon={Plug}
              label={t`Managed integrations`}
              to="/admin?section=services"
              detail={<Trans>{configured} configured</Trans>}
            />
            <ActionRow icon={CreditCard} label={t`AI & billing`} to="/admin?section=billing" />
          </div>
        </section>
        {security ? <AccessOverview /> : null}
      </div>
    </>
  );
}

function SignupBadge({ data }: { data: DeploymentOverview }) {
  return (
    <Badge variant={data.signupsEnabled ? "secondary" : "outline"}>
      {!data.signupsEnabled ? (
        <Trans>Closed</Trans>
      ) : data.signupRestrictionCount ? (
        <Plural value={data.signupRestrictionCount} one="# restriction" other="# restrictions" />
      ) : (
        <Trans>Open</Trans>
      )}
    </Badge>
  );
}

type Action = { icon: LucideIcon; label: string; to: string };

function ActionRow({ icon: Icon, label, to, detail }: Action & { detail?: ReactNode }) {
  return (
    <Link
      to={to}
      className="group flex min-w-0 items-center gap-2.5 rounded-md px-2 py-3 text-body outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">{label}</span>
      {detail ? <span className="shrink-0 text-label text-muted-foreground">{detail}</span> : null}
      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
