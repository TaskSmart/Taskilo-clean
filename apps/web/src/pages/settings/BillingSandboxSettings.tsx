import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BillingSandboxCheckoutKind } from "@rakazo/contracts";
import { BILLING_SANDBOX_OUTCOME_QUERY } from "@rakazo/contracts";
import { Button, buttonVariants } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { useSave, useSpaceQueries } from "../../lib/query/query";

export function BillingSandboxSettings() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data: sandbox } = useQuery({ ...queries.billing.sandbox.queryOptions(), retry: false });
  const checkout = useSave({
    save: (kind: BillingSandboxCheckoutKind, client) => client.billing.sandboxCheckout({ kind }),
    onSaved: ({ url }) => window.location.assign(url),
  });
  if (!sandbox) return null;
  const outcome = new URLSearchParams(window.location.search).get(BILLING_SANDBOX_OUTCOME_QUERY);

  return (
    <SettingsGroup title={t`${ph({ provider: sandbox.providerName })} sandbox`}>
      {!sandbox.checkoutAvailable ? (
        <SettingsRow
          label={t`Add sandbox credentials to the API environment.`}
          control={
            <a
              href={sandbox.setupUrl}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {t`Open setup`}
            </a>
          }
        />
      ) : (
        <>
          <SettingsRow
            label={t`Wallet payment`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={checkout.pending}
                onClick={() => checkout.run("top-up")}
              >
                {t`Test wallet checkout`}
              </Button>
            }
          />
          <SettingsRow
            label={t`Debit or credit card`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={checkout.pending}
                onClick={() => checkout.run("card-top-up")}
              >
                {t`Test card checkout`}
              </Button>
            }
          />
          {sandbox.subscriptionAvailable ? (
            <SettingsRow
              label={t`Monthly subscription`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={checkout.pending}
                  onClick={() => checkout.run("subscription")}
                >
                  {t`Test subscription`}
                </Button>
              }
            />
          ) : null}
          {checkout.error ? (
            <p role="alert" className="px-4 py-3 text-body text-destructive">
              {t`Could not open the sandbox checkout.`}
            </p>
          ) : null}
          {outcome === "paid" || outcome === "active" ? (
            <p role="status" className="px-4 py-3 text-body text-success">
              {outcome === "paid" ? t`Test payment completed.` : t`Test subscription is active.`}
            </p>
          ) : null}
          {outcome === "unverified" ? (
            <p role="alert" className="px-4 py-3 text-body text-destructive">
              {t`Could not confirm the sandbox checkout.`}
            </p>
          ) : null}
        </>
      )}
    </SettingsGroup>
  );
}
