import { Trans, useLingui } from "@lingui/react/macro";
import type { Routine } from "@rakazo/contracts";
import { ROUTINE_WATCH_MIN_MINUTES } from "@rakazo/contracts";
import { Button, Input, OptionSelect, Switch, Textarea } from "@rakazo/ui-web";
import { Eye, X } from "lucide-react";
import { useId } from "react";
import type { RoutineWatchDraft } from "../lib/routine-watch-draft";
export function WatchTriggerCard({
  watch,
  state,
  onChange,
  onRemove,
}: {
  watch: RoutineWatchDraft;
  state: Routine["watchState"];
  onChange: (watch: RoutineWatchDraft) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const status = !state
    ? null
    : state.outcome === "failed"
      ? t`Check failed: ${state.detail ?? ""}`
      : state.outcome === "changed"
        ? t`Last check ${new Date(state.checkedAt).toLocaleString()}: changed`
        : t`Last check ${new Date(state.checkedAt).toLocaleString()}: no changes`;
  return (
    <div className="rounded-xl border border-border p-3" data-testid="routine-watch-card">
      <div className="flex items-center gap-2.5 px-0.5">
        <Eye size={16} strokeWidth={1.6} className="text-muted-foreground" aria-hidden />
        <span className="flex-1 text-body text-foreground">
          <Trans>When something changes</Trans>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Remove change trigger`}
          onClick={onRemove}
          className="text-muted-foreground"
        >
          <X />
        </Button>
      </div>
      <div className="mt-3 space-y-3">
        <OptionSelect
          className="w-full"
          aria-label={t`What to watch`}
          value={watch.kind}
          onValueChange={(event) =>
            onChange({ ...watch, kind: event as RoutineWatchDraft["kind"] })
          }
          options={[
            { value: "files", label: t`Files or folders on the computer` },
            { value: "http", label: t`An HTTPS endpoint` },
            { value: "command", label: t`A command's output` },
            { value: "tool", label: t`An integration tool` },
          ]}
        />
        {watch.kind === "files" ? (
          <Textarea
            aria-label={t`Files or folders, one per line`}
            placeholder="reports/latest.csv"
            value={watch.paths}
            onChange={(e) => onChange({ ...watch, paths: e.target.value })}
            className="min-h-0"
          />
        ) : null}
        {watch.kind === "command" ? (
          <Input
            aria-label={t`Command`}
            placeholder="cat reports/status.json"
            value={watch.command}
            onChange={(e) => onChange({ ...watch, command: e.target.value })}
            className="font-mono text-label"
          />
        ) : null}
        {watch.kind === "http" ? (
          <Input
            aria-label={t`HTTPS URL`}
            type="url"
            placeholder="https://example.com/status"
            value={watch.url}
            onChange={(e) => onChange({ ...watch, url: e.target.value })}
            className="font-mono text-label"
          />
        ) : null}
        {watch.kind === "tool" ? (
          <>
            <Input
              aria-label={t`Tool name`}
              placeholder="brain_changed"
              value={watch.tool}
              onChange={(e) => onChange({ ...watch, tool: e.target.value })}
              className="font-mono text-label"
            />
            <Textarea
              aria-label={t`Tool arguments (JSON)`}
              value={watch.args}
              onChange={(e) => onChange({ ...watch, args: e.target.value })}
              rows={2}
              className="font-mono text-label"
            />
          </>
        ) : null}
        <label
          htmlFor={`${id}-every`}
          className="flex items-center gap-2 text-body text-muted-foreground"
        >
          <Trans>Check every</Trans>
          <Input
            id={`${id}-every`}
            type="number"
            min={ROUTINE_WATCH_MIN_MINUTES}
            max={1440}
            value={watch.everyMinutes || ""}
            onChange={(e) =>
              onChange({
                ...watch,
                everyMinutes: Number(e.target.value),
              })
            }
            onBlur={() =>
              onChange({
                ...watch,
                everyMinutes: Math.min(
                  1440,
                  Math.max(ROUTINE_WATCH_MIN_MINUTES, Math.round(watch.everyMinutes)),
                ),
              })
            }
            size="default"
            className="w-20"
          />
          <Trans>minutes</Trans>
        </label>
        {watch.kind !== "files" ? (
          <label
            htmlFor={`${id}-track`}
            className="block space-y-1.5 text-body text-muted-foreground"
          >
            <span>
              <Trans>Fields to compare (optional)</Trans>
            </span>
            <Input
              id={`${id}-track`}
              placeholder="id, modifiedTime"
              value={watch.track}
              onChange={(e) => onChange({ ...watch, track: e.target.value })}
              className="font-mono text-label"
            />
          </label>
        ) : null}
        <div className="flex items-center gap-2">
          <label
            htmlFor={`${id}-loud`}
            className="flex items-center gap-2 text-body text-muted-foreground"
          >
            <Switch
              id={`${id}-loud`}
              checked={watch.loud}
              onCheckedChange={(loud) => onChange({ ...watch, loud })}
            />
            <Trans>Report unchanged checks</Trans>
          </label>
        </div>
        {status ? (
          <p
            data-testid="routine-watch-status"
            className={`text-label ${state?.outcome === "failed" ? "text-destructive" : "text-muted-foreground/80"}`}
          >
            {status}
          </p>
        ) : null}
      </div>
    </div>
  );
}
