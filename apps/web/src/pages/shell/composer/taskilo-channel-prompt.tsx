import { Trans, useLingui } from "@lingui/react/macro";
import { Button, buttonVariants, toast } from "@rakazo/ui-web";

// Keep the previous prompt's keys so users who dismissed it are not asked again.
export const CHANNEL_PROMPT_SENT_KEY = "rakazo.githubStarPrompt.sent";
export const CHANNEL_PROMPT_DISMISSED_KEY = "rakazo.githubStarPrompt.dismissed";
const MESSAGES_BEFORE_ASKING = 5;
const TOAST_ID = "taskilo-channel-prompt";

let shownThisSession = false;

function dismiss() {
  try {
    localStorage.setItem(CHANNEL_PROMPT_DISMISSED_KEY, "1");
  } catch {}
}

/** Counts sent messages and invites the user to visit the Taskilo channel. */
export function recordMessageSent(): void {
  const channelUrl = import.meta.env.VITE_TASKILO_YOUTUBE_CHANNEL_URL;
  if (!channelUrl || shownThisSession) return;
  try {
    if (localStorage.getItem(CHANNEL_PROMPT_DISMISSED_KEY) !== null) return;
    const sent = (Number(localStorage.getItem(CHANNEL_PROMPT_SENT_KEY)) || 0) + 1;
    localStorage.setItem(CHANNEL_PROMPT_SENT_KEY, String(sent));
    if (sent <= MESSAGES_BEFORE_ASKING) return;
  } catch {
    // Storage that cannot be written could not keep a dismissal, so never ask.
    return;
  }
  shownThisSession = true;
  toast.custom(() => <TaskiloChannelPrompt channelUrl={channelUrl} />, {
    id: TOAST_ID,
    // The default bottom-right corner covers the composer.
    position: "top-right",
    duration: Number.POSITIVE_INFINITY,
    onDismiss: dismiss,
  });
}

export function resetChannelPromptSessionForTests() {
  shownThisSession = false;
}

function TaskiloChannelPrompt({ channelUrl }: { channelUrl: string }) {
  const { t } = useLingui();
  // Every close path saves the dismissal, so the prompt never returns.
  const close = () => {
    dismiss();
    toast.dismiss(TOAST_ID);
  };
  return (
    <aside
      aria-label={t`Enjoying Taskilo?`}
      className="w-full rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg"
    >
      <p className="text-body font-medium">
        <Trans>Enjoying Taskilo?</Trans>
      </p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          <Trans>Not now</Trans>
        </Button>
        <a
          className={buttonVariants()}
          href={channelUrl}
          target="_blank"
          rel="noreferrer"
          onClick={close}
        >
          <Trans>Visit YouTube channel</Trans>
        </a>
      </div>
    </aside>
  );
}
