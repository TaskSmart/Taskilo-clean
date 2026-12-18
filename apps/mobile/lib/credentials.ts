import type {
  BotSecretMetadata,
  BotSecretPutInput as CredentialInput,
  LoginFieldInput,
  VaultStructuredForm,
} from "@rakazo/contracts";
import {
  BotSecretPutInput,
  botSecretDestinationSchema,
  decodeLoginSecret,
  encodeLoginSecret,
  isSitelessAuth,
  structuredVaultValue,
} from "@rakazo/contracts";

export type CredentialForm = {
  title?: string;
  note?: string;
  name: string;
  origin: string;
  type: NonNullable<BotSecretMetadata["auth"]>["type"];
  username: string;
  headerName: string;
  value: string;
  fields?: LoginFieldInput[];
  otp?: string;
};

/** Validation is shared with the backend; protected values only enter the dedicated RPC body. */
export function credentialSubmission(
  botId: string,
  form: CredentialForm,
  structured: VaultStructuredForm = {},
): CredentialInput {
  const auth =
    form.type === "basic"
      ? { type: form.type, username: form.username.trim() }
      : form.type === "header"
        ? { type: form.type, name: form.headerName.trim() }
        : { type: form.type };
  return BotSecretPutInput.parse({
    botId,
    destination: botSecretDestinationSchema({ allowPrivateHttpOrigin: true }).parse({
      name: form.name.trim(),
      origin: isSitelessAuth(form.type) ? "" : form.origin.trim(),
      auth,
    }),
    value:
      form.type === "card" || form.type === "contact"
        ? structuredVaultValue(form.type, structured)
        : form.type === "login"
          ? form.fields
            ? encodeLoginSecret({
                fields: form.fields,
                ...(form.otp?.trim() ? { otp: form.otp } : {}),
              })
            : legacyLoginValue(form.username.trim(), form.value)
          : form.value,
  });
}

function legacyLoginValue(username: string, password: string): string {
  const value = JSON.stringify({ username, password });
  decodeLoginSecret(value);
  return value;
}
