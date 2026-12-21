import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { Bot, BotTemplateListing, ConnectionCatalogItem } from "@rakazo/contracts";
import { COACH_TEMPLATE_ID, isBotTemplateChanged } from "@rakazo/contracts";
import { botTemplateApps, formatCron, matchesCoachTemplate } from "@rakazo/core";
import { cronLabels } from "@rakazo/i18n/cron";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  SectionHeading,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  Bot as BotIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  Clock,
  Dumbbell,
  GitPullRequest,
  Inbox,
  LayoutTemplate,
  ScrollText,
  Sun,
  Telescope,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { ErrorNotice } from "../ErrorNotice";
import { PluginLogo, ROW_HOVER } from "../integrations/plugin-marketplace";
import { useBotTemplateCopy } from "./bot-template-copy";

const ICONS: Record<string, LucideIcon> = {
  "morning-briefing": Sun,
  "inbox-triage": Inbox,
  "pr-reviewer": GitPullRequest,
  "topic-watch": Telescope,
  [COACH_TEMPLATE_ID]: Dumbbell,
};

function TemplateIcon({ id, large = false }: { id: string; large?: boolean }) {
  const Icon = ICONS[id] ?? LayoutTemplate;
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center border border-border/60 bg-muted text-foreground ${
        large ? "h-14 w-14 rounded-2xl" : "h-10 w-10 rounded-xl"
      }`}
    >
      <Icon size={large ? 24 : 18} />
    </span>
  );
}

function Sample({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-background px-4 py-3 text-body">
      <ChatMarkdown>{text}</ChatMarkdown>
    </div>
  );
}

/** Ready-made bots. Creating one opens it; its routines stay paused until the user turns them on. */
export function BotTemplatesDialog({
  onClose,
  onOpenBot,
}: {
  onClose: () => void;
  onOpenBot: (bot: Bot) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const copy = useBotTemplateCopy();
  const cardId = useId();
  // Read afresh each time it opens: a template's bot may have been made or deleted since.
  const templates = useQuery({ ...queries.bots.templates.queryOptions(), staleTime: 0 });
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = templates.data?.find((template) => template.id === openId);

  function content() {
    if (templates.error)
      return (
        <ErrorNotice error={errorDetails(templates.error, t`Could not load templates`)}>
          <Button variant="outline" size="sm" onClick={() => void templates.refetch()}>
            <Trans>Retry</Trans>
          </Button>
        </ErrorNotice>
      );
    if (!templates.data)
      return (
        <div className="grid place-items-center py-10">
          <Spinner className="size-5 text-muted-foreground" aria-label={t`Loading…`} />
        </div>
      );
    if (open)
      return (
        <TemplateDetail
          template={open}
          onBack={() => setOpenId(null)}
          onOpenBot={onOpenBot}
          onChanged={() => void templates.refetch()}
        />
      );
    const query = search.toLocaleLowerCase().trim();
    const keywords = t`fitness, training, exercise, workout, nutrition, meal, food, calories, running, cardio, steps, health`;
    const matches = templates.data.filter((template) => {
      const { name, summary } = copy(template);
      return (
        `${name} ${summary}`.toLocaleLowerCase().includes(query) ||
        matchesCoachTemplate(template.id, query, keywords)
      );
    });
    // Coach is listed only in a Space no one else can open, so say where it is.
    const coachElsewhere =
      !templates.data.some(({ id }) => id === COACH_TEMPLATE_ID) &&
      matchesCoachTemplate(COACH_TEMPLATE_ID, query, keywords);
    return (
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
        <Input
          className="@lg:col-span-2"
          value={search}
          maxLength={120}
          aria-label={t`Search templates`}
          placeholder={t`Search templates`}
          type="search"
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
        {matches.length === 0 && query ? (
          <div className="flex items-center justify-between gap-2 @lg:col-span-2">
            <p className="text-body-sm text-muted-foreground">
              {coachElsewhere
                ? t`Coach is available in a private space.`
                : t`No templates match your search.`}
            </p>
            <Button variant="ghost" onClick={() => setSearch("")}>{t`Clear search`}</Button>
          </div>
        ) : null}
        {matches.map((template, index) => {
          const { name, summary, sample } = copy(template);
          const titleId = `${cardId}-${index}-title`;
          const summaryId = `${cardId}-${index}-summary`;
          return (
            <button
              key={template.id}
              type="button"
              data-testid="bot-template-card"
              aria-labelledby={titleId}
              aria-describedby={summaryId}
              onClick={() => setOpenId(template.id)}
              className={`flex min-w-0 flex-col gap-3 rounded-2xl border border-border/70 p-4 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${ROW_HOVER}`}
            >
              <span className="flex min-w-0 items-start gap-3">
                <TemplateIcon id={template.id} />
                <span className="min-w-0 flex-1">
                  <span
                    id={titleId}
                    className="block wrap-break-word text-body-lg font-medium text-foreground"
                  >
                    {name}
                  </span>
                  <span
                    id={summaryId}
                    className="block wrap-break-word text-body-sm text-muted-foreground"
                  >
                    {summary}
                  </span>
                </span>
              </span>
              {/* A glimpse of the example; the template's page shows all of it. */}
              <div className="mt-auto w-full overflow-hidden rounded-xl border border-border/60 bg-background">
                <div className="h-40 overflow-hidden px-3.5 py-2.5 text-body-sm mask-b-from-75%">
                  <ChatMarkdown>{sample}</ChatMarkdown>
                </div>
              </div>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        size="lg"
        showCloseButton={false}
        data-testid="bot-templates-dialog"
        className="h-auto bg-dialog"
      >
        <DialogHeader className="shrink-0 flex-row items-center justify-between px-4 pt-4 sm:px-8 sm:pt-6">
          <DialogTitle className="text-heading2 text-foreground">
            <Trans>Bot templates</Trans>
          </DialogTitle>
          <DialogClose
            render={<Button variant="ghost" size="icon-sm" aria-label={t`Close bot templates`} />}
          >
            <X />
          </DialogClose>
        </DialogHeader>
        <div className="@container min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-4 sm:px-8 sm:pb-6">
          {content()}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TemplateDetail({
  template,
  onBack,
  onOpenBot,
  onChanged,
}: {
  template: BotTemplateListing;
  onBack: () => void;
  onOpenBot: (bot: Bot) => void;
  onChanged: () => void;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const { name, summary, sample } = useBotTemplateCopy()(template);
  const [expanded, setExpanded] = useState<string | null>(null);
  const open = useSave({
    save: async (input: { create: true } | { botId: string }, rpc) =>
      "botId" in input
        ? rpc.bots.get({ botId: input.botId })
        : (
            await rpc.bots.createFromTemplate({
              templateId: template.id,
              version: template.version,
              name,
            })
          ).bot,
    stale: (input) => ("botId" in input ? [] : [queries.bots.list.key()]),
    closesScreen: true,
    onSaved: (bot) => onOpenBot(bot),
    onFailed: (error, input) => {
      if (!("botId" in input) && isBotTemplateChanged(error)) onChanged();
    },
  });
  const pending = open.pending;
  const creating = !(open.input && "botId" in open.input);
  const error = open.error
    ? errorDetails(
        creating && isBotTemplateChanged(open.error)
          ? t`This template was just updated. Check it again.`
          : open.error,
        creating ? t`Could not create the bot` : t`Could not open the bot`,
      )
    : null;
  const catalog = useQuery({
    ...queries.connections.catalog.queryOptions({ input: {} }),
    enabled: template.apps.length > 0,
  });
  const apps = botTemplateApps(template, catalog.data ?? []);
  const schedule = (crons: string[]) =>
    crons.map((cron) => formatCron(cron, cronLabels(i18n.locale))).join(", ");

  const rows: { key: string; icon: LucideIcon; title: string; detail: string; body?: string }[] = [
    {
      key: "bot",
      icon: BotIcon,
      title: name,
      detail: t`Instructions`,
      body: template.instructions,
    },
    ...template.skills.map((skill) => ({
      key: `skill:${skill.name}`,
      icon: ScrollText,
      title: skill.name,
      detail: t`Skill`,
      body: skill.body,
    })),
    ...template.routines.map((routine, index) => ({
      key: `routine:${index}`,
      icon: Clock,
      title: routine.name,
      detail: t`${schedule(routine.crons)}, paused until you turn it on`,
      body: routine.prompt,
    })),
  ];

  return (
    <div data-testid="bot-template-detail" className="space-y-7">
      <div className="flex items-start gap-4">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="mt-3.5 -ms-2 text-muted-foreground"
          aria-label={t`Back`}
          disabled={pending}
          onClick={onBack}
        >
          <ChevronLeft />
        </Button>
        <TemplateIcon id={template.id} large />
        <div className="min-w-0 flex-1 pt-1">
          <h2 className="truncate text-heading2 font-semibold text-foreground">{name}</h2>
          <p className="text-body text-muted-foreground">{summary}</p>
        </div>
        <div className="shrink-0 pt-2">
          {template.botId ? (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => open.run({ botId: template.botId! })}
            >
              {template.id === COACH_TEMPLATE_ID ? <Trans>Open Coach</Trans> : <Trans>Open</Trans>}
            </Button>
          ) : (
            <Button
              size="lg"
              className="px-5"
              disabled={pending}
              onClick={() => open.run({ create: true })}
            >
              {pending ? (
                <Trans>Creating…</Trans>
              ) : template.id === COACH_TEMPLATE_ID ? (
                <Trans>Create Coach</Trans>
              ) : (
                <Trans>Create bot</Trans>
              )}
            </Button>
          )}
        </div>
      </div>

      {error ? <ErrorNotice error={error} /> : null}

      <Sample text={sample} />
      {template.id === COACH_TEMPLATE_ID ? (
        <p className="text-body-sm text-muted-foreground">{t`Only you can open Coach in this Space.`}</p>
      ) : null}

      <section className="space-y-2">
        <SectionHeading className="px-1">
          <Trans>Adds</Trans>
        </SectionHeading>
        <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
          {rows.map((row) => {
            const Icon = row.icon;
            const isOpen = expanded === row.key;
            return (
              <li key={row.key}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setExpanded(isOpen ? null : row.key)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <Icon size={16} className="shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-lg font-medium">{row.title}</span>
                    <span className="block truncate text-body-sm text-muted-foreground">
                      {row.detail}
                    </span>
                  </span>
                  <ChevronDown
                    size={16}
                    className={`shrink-0 text-muted-foreground transition-transform ${
                      isOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {isOpen && row.body ? (
                  <div className="mx-4 mb-3 rounded-lg bg-background px-3.5 py-2.5 text-body-sm">
                    <ChatMarkdown>{row.body}</ChatMarkdown>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {apps.length ? <AppsSection apps={apps} /> : null}
    </div>
  );
}

function AppsSection({ apps }: { apps: ConnectionCatalogItem[] }) {
  const { t } = useLingui();
  return (
    <section className="space-y-2">
      <SectionHeading className="px-1">
        <Trans>Works with</Trans>
      </SectionHeading>
      <ul className="divide-y divide-border/60 rounded-xl border border-border/70">
        {apps.map((app) => (
          <li key={app.slug} className="flex items-center gap-3 px-4 py-3">
            <PluginLogo name={app.name} logo={app.logo} />
            <span className="min-w-0 flex-1 truncate text-body-lg font-medium">{app.name}</span>
            {app.connected ? (
              <Check role="img" aria-label={t`Connected`} className="size-4 text-success" />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
