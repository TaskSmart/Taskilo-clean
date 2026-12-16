import { useLingui } from "@lingui/react/macro";
import { coachDate } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { newClientId } from "../../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorText } from "../../../../lib/query/user-error";

/** Keeps a saved meal, or one serving of a saved recipe, as a template to log again. */
export function CoachTemplateSave({ botId, sourceId }: { botId: string; sourceId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // One id per attempt, so a retried save after a lost answer keeps one template.
  const [id] = useState(newClientId);
  const [saved, setSaved] = useState(false);
  const save = useSave({
    save: (_, rpc) => rpc.coach.nutrition.saveTemplate({ botId, id, date: coachDate(), sourceId }),
    stale: [queries.coach.entries.key()],
    onSaved: () => setSaved(true),
  });
  if (saved)
    return (
      <p role="status" className="text-body-sm text-muted-foreground">
        {t`Saved as a meal template.`}
      </p>
    );
  return (
    <div className="grid justify-items-start gap-1">
      <Button type="button" variant="secondary" disabled={save.pending} onClick={() => save.run()}>
        {t`Save as template`}
      </Button>
      {save.error ? <Notice tone="error">{errorText(save.error)}</Notice> : null}
    </div>
  );
}
