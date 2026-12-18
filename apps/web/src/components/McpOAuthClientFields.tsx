import { Trans } from "@lingui/react/macro";
import type { McpOAuthClientConfig, McpStdioOAuthClientConfig } from "@rakazo/contracts";
import { Field, FieldGroup, FieldLabel, Input } from "@rakazo/ui-web";
import { useId } from "react";

export type McpOAuthClientDraft = {
  authorizationServer: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  authorizationParams: string;
};

export function mcpOAuthClientDraft(clientId = "", authorizationServer = ""): McpOAuthClientDraft {
  return { authorizationServer, clientId, clientSecret: "", scope: "", authorizationParams: "" };
}

/** Blank optional fields preserve masked settings when the client ID is unchanged. */
export function mcpOAuthClientInput(draft: McpOAuthClientDraft): McpOAuthClientConfig | undefined {
  if (
    ![draft.clientId, draft.clientSecret, draft.scope, draft.authorizationParams].some((value) =>
      value.trim(),
    )
  )
    return undefined;
  return {
    clientId: draft.clientId.trim(),
    ...(draft.clientSecret ? { clientSecret: draft.clientSecret } : {}),
    ...(draft.scope.trim() ? { scope: draft.scope.trim() } : {}),
    ...(draft.authorizationParams.trim()
      ? { authorizationParams: draft.authorizationParams.trim() }
      : {}),
  };
}

export function mcpStdioOAuthClientInput(
  draft: McpOAuthClientDraft,
): McpStdioOAuthClientConfig | undefined {
  const client = mcpOAuthClientInput(draft);
  if (!client && !draft.authorizationServer.trim()) return undefined;
  return { ...(client ?? { clientId: "" }), authorizationServer: draft.authorizationServer.trim() };
}

export function McpOAuthClientFields({
  value,
  onChange,
  stdio = false,
}: {
  value: McpOAuthClientDraft;
  stdio?: boolean;
  onChange: (value: McpOAuthClientDraft) => void;
}) {
  const id = useId();
  return (
    <FieldGroup className="mt-3">
      {stdio ? (
        <Field>
          <FieldLabel htmlFor={`${id}-issuer`}>
            <Trans>Authorization server</Trans>
          </FieldLabel>
          <Input
            id={`${id}-issuer`}
            value={value.authorizationServer}
            autoComplete="off"
            onChange={(event) => onChange({ ...value, authorizationServer: event.target.value })}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor={`${id}-clientId`}>
          <Trans>Client ID</Trans>
        </FieldLabel>
        <Input
          id={`${id}-clientId`}
          value={value.clientId}
          autoComplete="off"
          onChange={(event) => onChange({ ...value, clientId: event.target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-clientSecret`}>
          <Trans>Client secret</Trans>
        </FieldLabel>
        <Input
          id={`${id}-clientSecret`}
          type="password"
          value={value.clientSecret}
          autoComplete="new-password"
          onChange={(event) => onChange({ ...value, clientSecret: event.target.value })}
        />
      </Field>
      <details>
        <summary className="cursor-pointer text-body text-muted-foreground">
          <Trans>Authorization options</Trans>
        </summary>
        <FieldGroup className="mt-3">
          <Field>
            <FieldLabel htmlFor={`${id}-scope`}>
              <Trans>Scopes</Trans>
            </FieldLabel>
            <Input
              id={`${id}-scope`}
              value={value.scope}
              autoComplete="off"
              onChange={(event) => onChange({ ...value, scope: event.target.value })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-authorizationParams`}>
              <Trans>Authorization parameters</Trans>
            </FieldLabel>
            <Input
              id={`${id}-authorizationParams`}
              value={value.authorizationParams}
              autoComplete="off"
              onChange={(event) => onChange({ ...value, authorizationParams: event.target.value })}
            />
          </Field>
        </FieldGroup>
      </details>
    </FieldGroup>
  );
}
