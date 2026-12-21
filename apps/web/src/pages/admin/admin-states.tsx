import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Spinner } from "@rakazo/ui-web";
import { ErrorNotice } from "../../components/ErrorNotice";
import { errorDetails } from "../../lib/query/user-error";

export function AdminSkeleton() {
  const { t } = useLingui();
  return (
    <div className="grid place-items-center py-10" role="status" aria-label={t`Loading…`}>
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  );
}

export function AdminRetry({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useLingui();
  return (
    <ErrorNotice error={errorDetails(error, t`Could not load this section.`)}>
      <Button variant="outline" size="sm" onClick={retry}>
        <Trans>Retry</Trans>
      </Button>
    </ErrorNotice>
  );
}
