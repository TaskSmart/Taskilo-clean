import { Trans, useLingui } from "@lingui/react/macro";

export function UnreadDivider() {
  const { t } = useLingui();
  return (
    <div
      data-testid="unread-divider"
      className="flex items-center gap-3 py-2 text-label font-semibold uppercase tracking-wide text-foreground"
    >
      <hr aria-label={t`New messages`} className="h-px flex-1 border-0 bg-border" />
      <span aria-hidden="true">
        <Trans>New</Trans>
      </span>
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}
