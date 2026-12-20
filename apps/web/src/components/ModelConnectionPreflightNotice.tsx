import { Trans, useLingui } from "@lingui/react/macro";
import { sanitizeModelConnectionError } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import type { ModelPreflightFailure } from "../lib/model-connection-preflight";
import {
  loadStoredModelAuth,
  modelPreflightSuccessMessage,
  runModelConnectionPreflight,
} from "../lib/model-connection-preflight";
import { rpc } from "../lib/query/rpc";
import { SuccessPop } from "./ai/primitives";

export function ModelPreflightFeedback({
  success,
  failure,
}: {
  success: string | null;
  failure: ModelPreflightFailure | null;
}) {
  if (success) {
    return (
      <div className="mt-2" role="status">
        <SuccessPop label={success} />
      </div>
    );
  }
  if (!failure) return null;
  const needsSignIn = failure.outcome === "needs_sign_in";
  return (
    <div className="mt-2 space-y-1 text-body-sm" role={needsSignIn ? "status" : "alert"}>
      <p className={needsSignIn ? "text-muted-foreground" : "text-destructive"}>
        {failure.message}
      </p>
      <p className="text-muted-foreground">{failure.nextAction}</p>
    </div>
  );
}

export function modelPreflightTestingLabel(
  testing: boolean,
  kind: "api-key" | "sign-in",
): ReactNode {
  if (testing) return <Trans>Testing…</Trans>;
  return kind === "api-key" ? <Trans>Test API key</Trans> : <Trans>Test sign-in</Trans>;
}

type TestResult = Awaited<ReturnType<typeof runModelConnectionPreflight>>;

export function ModelConnectionTest({
  provider,
  modelId,
  apiKey,
  subscription,
  catalogProbe,
  disabled,
}: {
  provider: string;
  modelId: string;
  apiKey: string;
  subscription: boolean;
  catalogProbe?: boolean;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const signIn = subscription && !apiKey.trim();
  // Keep read-only probe results local. A key never belongs in a query cache or DOM key.
  const draft = useMemo(
    () => ({ provider, modelId, apiKey, signIn, catalogProbe, id: Symbol() }),
    [provider, modelId, apiKey, signIn, catalogProbe],
  );
  const [check, setCheck] = useState<{ draft: symbol; result?: TestResult }>();
  if (!signIn && !catalogProbe) return null;
  const current = check?.draft === draft.id ? check : undefined;
  const checking = !!current && !current.result;
  const result = current?.result;
  async function testConnection() {
    setCheck({ draft: draft.id });
    const result = await runModelConnectionPreflight({
      provider,
      modelId,
      apiKey,
      catalogProbe,
      authKind: signIn ? "oauth" : "api-key",
      ...(signIn
        ? await loadStoredModelAuth(provider, () => rpc.models.credentials(), modelId)
        : {}),
      probeCatalog: (input) => rpc.models.probeCatalog(input),
    });
    setCheck((last) => (last?.draft === draft.id ? { draft: draft.id, result } : last));
  }
  return (
    <div className="mt-2">
      <Button
        type="button"
        size="sm"
        variant="text"
        disabled={disabled || checking || (!signIn && apiKey.trim().length < 8)}
        onClick={() => void testConnection()}
      >
        {modelPreflightTestingLabel(checking, signIn ? "sign-in" : "api-key")}
      </Button>
      <ModelPreflightFeedback
        success={
          result?.ok
            ? signIn
              ? t`A subscription credential is stored securely.`
              : modelPreflightSuccessMessage(result.discoveredModels.length)
            : null
        }
        failure={
          result && !result.ok
            ? {
                ...result.failure,
                message: sanitizeModelConnectionError(result.failure.message, [apiKey.trim()]),
              }
            : null
        }
      />
    </div>
  );
}
