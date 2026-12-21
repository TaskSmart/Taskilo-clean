import { useLingui } from "@lingui/react/macro";
import type { CoachEntry } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { Notice } from "../../../../components/Notice";
import { newClientId } from "../../../../lib/platform/client-id";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { CoachTextField } from "../coach-fields";

/** Keeps a recorded cardio route to run again. Shows nothing for cardio without a route. */
export function CoachRouteSave({
  botId,
  cardio,
  onSaved,
}: {
  botId: string;
  cardio: CoachEntry;
  onSaved?: (routeId: string) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [id] = useState(newClientId);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState(cardio.entry.kind === "cardio" ? cardio.entry.name : "");
  const save = useSave({
    save: (routeName: string, rpc) =>
      rpc.coach.training.saveRoute({ botId, id, cardioId: cardio.id, name: routeName }),
    stale: [queries.coach.training.routes.key({ input: { botId } })],
    onSaved: () => onSaved?.(id),
  });
  if (cardio.entry.kind !== "cardio" || !cardio.entry.route) return null;
  if (save.input && !save.pending && !save.error)
    return <p className="text-body text-muted-foreground">{t`Route saved`}</p>;
  if (!naming)
    return (
      <div>
        <Button variant="secondary" onClick={() => setNaming(true)}>{t`Save route`}</Button>
      </div>
    );
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        save.run(name.trim());
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <CoachTextField label={t`Route name`} value={name} maxLength={120} onChange={setName} />
        <Button type="submit" disabled={save.pending || !name.trim()}>{t`Save route`}</Button>
        <Button variant="secondary" onClick={() => setNaming(false)}>{t`Cancel`}</Button>
      </div>
      {save.error ? <Notice tone="error">{save.error.message}</Notice> : null}
    </form>
  );
}
