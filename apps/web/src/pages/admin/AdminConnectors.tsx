import { Trans, useLingui } from "@lingui/react/macro";
import type { DashboardConnector } from "@rakazo/contracts";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  SectionHeading,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { ErrorNotice } from "../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorDetails } from "../../lib/query/user-error";
import { AdminRetry, AdminSkeleton } from "./admin-states";

export function AdminConnectors() {
  const queries = useSpaceQueries();
  const connectors = useQuery({
    ...queries.adminDashboard.connectors.queryOptions(),
    refetchOnWindowFocus: true,
  });
  return (
    <section aria-labelledby="managed-connectors" className="rounded-xl border bg-card p-4 sm:p-5">
      <SectionHeading id="managed-connectors" as="h2">
        <Trans>Managed integrations</Trans>
      </SectionHeading>
      {connectors.isPending ? (
        <AdminSkeleton />
      ) : connectors.isError ? (
        <div className="mt-3">
          <AdminRetry error={connectors.error} retry={() => void connectors.refetch()} />
        </div>
      ) : connectors.data.length ? (
        <ul className="mt-2 divide-y">
          {connectors.data.map((connector) => (
            <li key={connector.id} className="flex items-center gap-2 py-3">
              <span className="min-w-0 flex-1 break-words text-body">{connector.label}</span>
              <Badge variant={connector.configured ? "secondary" : "outline"}>
                {connector.configured ? <Trans>Configured</Trans> : <Trans>Not configured</Trans>}
              </Badge>
              <ConnectorDialog connector={connector} />
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="mt-3 text-body-sm text-muted-foreground">
          <Trans>No managed providers available.</Trans>
        </p>
      )}
    </section>
  );
}

function ConnectorDialog({ connector }: { connector: DashboardConnector }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const { label, configured } = connector;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={configured ? t`Replace ${label} credentials` : t`Set up ${label}`}
          />
        }
      >
        {configured ? <Trans>Replace</Trans> : <Trans>Set up</Trans>}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          <Trans>Taskilo verifies these credentials before saving them for this deployment.</Trans>
        </DialogDescription>
        {open ? <ConnectorForm connector={connector} onSaved={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ConnectorForm({
  connector,
  onSaved,
}: {
  connector: DashboardConnector;
  onSaved: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const id = useId();
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      connector.fields.map((field) => [
        field.id,
        field.type === "select" ? field.defaultValue : "",
      ]),
    ),
  );
  const save = useSave({
    save: (fields: Record<string, string>, rpc) =>
      rpc.adminDashboard.saveConnector({ provider: connector.id, fields }),
    stale: [
      queries.adminDashboard.connectors.key(),
      queries.adminDashboard.overview.key(),
      queries.connections.catalog.key(),
    ],
    onSaved: () => {
      onSaved();
      toast.success(t`Connector credentials saved.`);
    },
  });
  function edit(field: string, value: string) {
    save.reset();
    setDraft((previous) => ({ ...previous, [field]: value }));
  }
  const complete = connector.fields.every((field) => draft[field.id]?.trim());
  return (
    <form
      autoComplete="off"
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (complete) save.run(draft);
      }}
    >
      <FieldGroup className="gap-4">
        {connector.fields.map((field) => {
          const fieldId = `${id}-${field.id}`;
          return (
            <Field key={field.id}>
              <FieldLabel htmlFor={fieldId}>{field.label}</FieldLabel>
              {field.type === "select" ? (
                <OptionSelect
                  id={fieldId}
                  value={draft[field.id] ?? null}
                  options={field.options}
                  disabled={save.pending}
                  onValueChange={(value) => edit(field.id, value)}
                />
              ) : (
                <Input
                  id={fieldId}
                  type={field.type}
                  autoComplete={field.type === "password" ? "new-password" : "off"}
                  spellCheck={false}
                  value={draft[field.id] ?? ""}
                  required
                  disabled={save.pending}
                  onChange={(event) => edit(field.id, event.target.value)}
                />
              )}
            </Field>
          );
        })}
      </FieldGroup>
      {save.error ? (
        <ErrorNotice
          error={errorDetails(save.error, t`Could not save the connector credentials.`)}
        />
      ) : null}
      <Button type="submit" disabled={!complete || save.pending}>
        {save.pending ? <Trans>Verifying…</Trans> : <Trans>Verify and save</Trans>}
      </Button>
    </form>
  );
}
