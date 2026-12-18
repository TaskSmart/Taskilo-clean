import { useLingui } from "@lingui/react/macro";
import type { BotSecretMetadata, VaultStructuredForm } from "@rakazo/contracts";
import { VAULT_CARD_FIELDS, VAULT_CONTACT_FIELDS } from "@rakazo/contracts";
import { Input, OptionSelect } from "@rakazo/ui-web";
import { useId } from "react";

export function VaultStructuredFields({
  type,
  value,
  onChange,
  contacts = [],
}: {
  contacts?: Pick<BotSecretMetadata, "name" | "title">[];
  type: "card" | "contact";
  value: VaultStructuredForm;
  onChange: (value: VaultStructuredForm) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const labels: Record<string, string> = {
    number: t`Card number`,
    expiry: t`Expiry`,
    cvc: t`Security code`,
    name: type === "card" ? t`Name on card` : t`Name`,
    billing: t`Billing contact`,
    line1: t`Address`,
    line2: t`Address line 2`,
    city: t`City`,
    region: t`State or region`,
    postalCode: t`Postal code`,
    country: t`Country`,
    phone: t`Phone`,
    email: t`Email`,
  };
  return (type === "card" ? VAULT_CARD_FIELDS : VAULT_CONTACT_FIELDS).map((key) =>
    key === "billing" ? (
      contacts.length ? (
        <label
          key={key}
          htmlFor={`${id}-${key}`}
          className="mt-3 block text-body-sm text-muted-foreground"
        >
          {labels[key]}
          <OptionSelect
            id={`${id}-${key}`}
            value={value.billing ?? ""}
            onValueChange={(event) => onChange({ ...value, billing: event })}
            className="mt-1.5"
            options={[
              { value: "", label: t`None` },
              ...contacts.map((contact) => ({
                value: contact.name,
                label: contact.title || contact.name,
              })),
            ]}
          />
        </label>
      ) : null
    ) : (
      <label
        key={key}
        htmlFor={`${id}-${key}`}
        className="mt-3 block text-body-sm text-muted-foreground"
      >
        {labels[key]}
        <Input
          id={`${id}-${key}`}
          type={key === "number" || key === "cvc" ? "password" : "text"}
          autoComplete="off"
          spellCheck={false}
          value={value[key] ?? ""}
          onChange={(event) => onChange({ ...value, [key]: event.target.value })}
          className="mt-1.5"
        />
      </label>
    ),
  );
}
