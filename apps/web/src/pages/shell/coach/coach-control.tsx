import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { useSpaceQueries } from "../../../lib/query/query";

const CoachDialog = lazy(() => import("./coach-dialog"));

export function CoachControl({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const [open, setOpen] = useState(false);
  const status = useQuery(queries.coach.status.queryOptions({ input: { botId } }));
  if (!status.data?.available) return null;
  return (
    <>
      <Button variant="floating" onClick={() => setOpen(true)}>{t`Today`}</Button>
      {open ? (
        <Suspense>
          <CoachDialog botId={botId} onClose={() => setOpen(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
