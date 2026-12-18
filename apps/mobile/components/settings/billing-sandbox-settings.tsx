import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { BillingSandboxCheckoutKind } from "@rakazo/contracts";
import { BILLING_SANDBOX_OUTCOME_QUERY } from "@rakazo/contracts";
import { Alert, Linking } from "react-native";
import { openHostedBillingSession } from "../../lib/billing/billing";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import type { SettingsTarget } from "../../lib/query/settings-target";
import { SettingsGroup, SettingsRow } from "./settings-group";

export function BillingSandboxSettings({ spaceId }: { spaceId?: string }) {
  const { t } = useLingui();
  const { data: sandbox } = useScreenQuery(rpcQuery("billing/sandbox", undefined, spaceId));
  const target: SettingsTarget | undefined = spaceId ? { scope: "space", spaceId } : undefined;
  const checkout = useSave({
    target,
    save: async (kind: BillingSandboxCheckoutKind, send) => {
      const { url } = await send("billing/sandboxCheckout", { kind, client: "mobile" });
      const result = await openHostedBillingSession(url);
      return result ? new URL(result).searchParams.get(BILLING_SANDBOX_OUTCOME_QUERY) : null;
    },
    onSaved: (outcome) => {
      if (outcome === "paid") Alert.alert(t`Test payment completed.`);
      if (outcome === "active") Alert.alert(t`Test subscription is active.`);
      if (outcome === "unverified") Alert.alert(t`Could not confirm the sandbox checkout.`);
    },
    onFailed: () => Alert.alert(t`Could not open the sandbox checkout.`),
  });
  if (!sandbox) return null;

  return (
    <SettingsGroup label={t`${ph({ provider: sandbox.providerName })} sandbox`}>
      {!sandbox.checkoutAvailable ? (
        <SettingsRow
          title={t`Open setup`}
          detail={t`Add sandbox credentials to the API environment.`}
          onPress={() =>
            Linking.openURL(sandbox.setupUrl).catch(() =>
              Alert.alert(t`Could not open sandbox setup.`),
            )
          }
          chevron="right"
        />
      ) : (
        <>
          <SettingsRow
            title={t`Test wallet checkout`}
            onPress={() => checkout.run("top-up")}
            disabled={checkout.pending}
            chevron="right"
          />
          <SettingsRow
            title={t`Test card checkout`}
            onPress={() => checkout.run("card-top-up")}
            disabled={checkout.pending}
            chevron="right"
          />
        </>
      )}
      {sandbox.subscriptionAvailable ? (
        <SettingsRow
          title={t`Test monthly subscription`}
          onPress={() => checkout.run("subscription")}
          disabled={checkout.pending}
          chevron="right"
        />
      ) : null}
    </SettingsGroup>
  );
}
