import type { BotSecretMetadata, VaultStructuredForm } from "@rakazo/contracts";
import { VAULT_CARD_FIELDS, VAULT_CONTACT_FIELDS } from "@rakazo/contracts";
import { Text, TextInput, View } from "react-native";
import { useI18n } from "../lib/i18n/i18n";
import { useMobileTokens } from "../lib/native/native";
import { MenuPicker } from "./ui/menu-picker";

export function VaultStructuredFields({
  type,
  value,
  onChange,
  disabled,
  contacts = [],
}: {
  contacts?: Pick<BotSecretMetadata, "name" | "title">[];
  type: "card" | "contact";
  value: VaultStructuredForm;
  onChange: (value: VaultStructuredForm) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const tokens = useMobileTokens();
  const labels: Record<string, string> = {
    number: t("Card number"),
    expiry: t("Expiry"),
    cvc: t("Security code"),
    name: type === "card" ? t("Name on card") : t("Name"),
    billing: t("Billing contact"),
    line1: t("Address"),
    line2: t("Address line 2"),
    city: t("City"),
    region: t("State or region"),
    postalCode: t("Postal code"),
    country: t("Country"),
    phone: t("Phone"),
    email: t("Email"),
  };
  return (type === "card" ? VAULT_CARD_FIELDS : VAULT_CONTACT_FIELDS).map((key) =>
    key === "billing" ? (
      contacts.length ? (
        <MenuPicker
          key={key}
          label={labels[key]!}
          value={value.billing ?? ""}
          choices={[
            { key: "", label: t("None") },
            ...contacts.map((contact) => ({
              key: contact.name,
              label: contact.title || contact.name,
            })),
          ]}
          onChange={(key) => {
            if (!disabled) onChange({ ...value, billing: key });
          }}
        />
      ) : null
    ) : (
      <View key={key} style={{ gap: 6 }}>
        <Text style={{ color: tokens.mutedForeground }}>{labels[key]}</Text>
        <TextInput
          accessibilityLabel={labels[key]}
          value={value[key] ?? ""}
          editable={!disabled}
          onChangeText={(text) => onChange({ ...value, [key]: text })}
          secureTextEntry={key === "number" || key === "cvc"}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          textContentType="none"
          style={{
            color: tokens.foreground,
            borderColor: tokens.border,
            borderWidth: 1,
            borderRadius: 10,
            padding: 12,
          }}
        />
      </View>
    ),
  );
}
