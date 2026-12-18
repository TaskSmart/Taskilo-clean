import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import type { ArtifactTarget } from "../lib/pages/artifact-open";
import { useSave } from "../lib/query/query";
import { errorText } from "../lib/query/user-error";

export function BackgroundHelperStop({
  target,
  messageId,
  onRefresh,
}: {
  target: ArtifactTarget;
  messageId: string;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLingui();
  const stop = useSave({
    save: async (_, client) => {
      await client.threads.stop({ ...target, helperMessageId: messageId });
      await onRefresh();
    },
  });
  const error = stop.error && errorText(stop.error, t`Failed to stop`);
  return (
    <div className="mt-2">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={stop.pending}
        onClick={() => stop.run()}
      >
        <Trans>Stop</Trans>
      </Button>
      {error ? (
        <p role="alert" className="text-body text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
