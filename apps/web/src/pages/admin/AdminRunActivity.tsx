import { useLingui } from "@lingui/react/macro";
import type { DashboardRunActivity } from "@rakazo/contracts";

export function AdminRunActivity({ runs }: { runs: DashboardRunActivity }) {
  const { t, i18n } = useLingui();
  const number = new Intl.NumberFormat(i18n.locale || "en");
  const labels = {
    user: t`Chat`,
    messaging: t`Messaging`,
    routine: t`Routines`,
    webhook: t`Webhooks`,
  };
  const features = (Object.keys(labels) as (keyof DashboardRunActivity)[]).sort(
    (a, b) => runs[b] - runs[a],
  );
  return (
    <dl className="divide-y">
      {features.map((feature) => (
        <div key={feature} className="flex justify-between gap-3 py-2 text-body">
          <dt>{labels[feature]}</dt>
          <dd className="tabular-nums">{number.format(runs[feature])}</dd>
        </div>
      ))}
    </dl>
  );
}
