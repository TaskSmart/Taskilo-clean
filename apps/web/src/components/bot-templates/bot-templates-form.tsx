import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { Bot, BotTemplateListing } from "@rakazo/contracts";
import { isBotTemplateChanged } from "@rakazo/contracts";
import { botTemplateAppNames, formatCron } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { useSave } from "../../lib/query/query";
import { rpc, selectedSpaceId } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { useBotTemplateCopy } from "./bot-template-copy";

/** Preview the reviewed content before the import transaction creates anything. */
export function BotTemplatesForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (bot: Bot) => void;
}) {
  const { t } = useLingui();
  const copy = useBotTemplateCopy();
  const owner = useRef(selectedSpaceId());
  const mounted = useRef(true);
  const [templates, setTemplates] = useState<BotTemplateListing[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const current = () => mounted.current && selectedSpaceId() === owner.current;
  async function load() {
    setLoading(true);
    setError(null);
    try {
      const rows = await rpc.bots.templates(undefined, { context: { spaceId: owner.current } });
      if (current()) setTemplates(rows);
    } catch (err) {
      if (current()) setError(errorText(err, t`Could not load templates`));
    } finally {
      if (current()) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, []);
  const template = templates?.find((item) => item.id === selected);
  const { pending: busy, run: createTemplate } = useSave({
    save: (item: NonNullable<typeof template>, client) =>
      client.bots.createFromTemplate(
        { templateId: item.id, version: item.version, name: copy(item).name },
        { context: { spaceId: owner.current } },
      ),
    onSaved: ({ bot }) => {
      if (current()) onCreated(bot);
    },
    onFailed: async (err) => {
      if (!current()) return;
      if (isBotTemplateChanged(err)) {
        await load();
        if (current()) setError(t`This template changed. Review it again before creating the bot.`);
      } else setError(errorText(err, t`Could not create bot`));
    },
  });
  function create() {
    if (!template || busy || !current()) return;
    setError(null);
    createTemplate(template);
  }
  return (
    <div data-testid="bot-templates">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-body-lg">
          <Trans>Bot templates</Trans>
        </h2>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => (template ? setSelected(null) : onClose())}
        >
          <Trans>Back</Trans>
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mb-4 text-body-sm text-destructive">
          {error}
        </p>
      ) : null}
      {!templates && loading ? (
        <p className="text-body-sm text-muted-foreground">
          <Trans>Loading…</Trans>
        </p>
      ) : !templates ? (
        <Button variant="outline" onClick={() => void load()}>
          <Trans>Retry</Trans>
        </Button>
      ) : !template ? (
        <div className="grid gap-3">
          {templates.map((item) => {
            const label = copy(item);
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`template-${item.id}`}
                className="rounded-xl border border-border bg-card p-4 text-start hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setSelected(item.id)}
              >
                <span className="block text-body font-medium">{label.name}</span>
                <span className="mt-1 block text-body-sm text-muted-foreground">
                  {label.summary}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-5" data-testid="bot-template-preview">
          <h3 className="text-body-lg">{copy(template).name}</h3>
          <div className="rounded-xl border border-border bg-muted p-4">
            <ChatMarkdown>{copy(template).sample}</ChatMarkdown>
          </div>
          <details>
            <summary className="cursor-pointer text-body">
              <Trans>Instructions</Trans>
            </summary>
            <div className="mt-2 text-body-sm">
              <ChatMarkdown>{template.instructions}</ChatMarkdown>
            </div>
          </details>
          {template.skills.map((skill) => (
            <details key={skill.name}>
              <summary className="cursor-pointer text-body">{skill.name}</summary>
              <p className="mt-2 text-body-sm text-muted-foreground">{skill.description}</p>
              <ChatMarkdown>{skill.body}</ChatMarkdown>
            </details>
          ))}
          {template.routines.length ? (
            <section>
              <h4 className="text-body">
                <Trans>Routines</Trans>
              </h4>
              {template.routines.map((routine) => (
                <div
                  key={routine.name}
                  className="mt-2 rounded-lg border border-border p-3 text-body-sm"
                >
                  <p>{routine.name}</p>
                  <p className="text-muted-foreground">
                    {routine.crons.map((cron) => formatCron(cron)).join(", ")}
                    <span className="block">
                      <Trans>Paused</Trans>
                    </span>
                  </p>
                  <p className="mt-1">{routine.prompt}</p>
                </div>
              ))}
            </section>
          ) : null}
          {template.apps.length ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Optional apps</Trans>: {botTemplateAppNames(template).join(", ")}
            </p>
          ) : null}
          <p className="text-body-sm text-muted-foreground">
            <Trans>Routines start paused. You choose which apps to connect.</Trans>
          </p>
          <Button disabled={busy} onClick={() => void create()}>
            {busy ? (
              <Trans>Creating…</Trans>
            ) : template.botId ? (
              <Trans>Open bot</Trans>
            ) : (
              <Trans>Create bot</Trans>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
