import { createHash, randomBytes } from "node:crypto";

/** Long enough for the browser to start the download it was issued for. */
export const ACCOUNT_EXPORT_TOKEN_MS = 60_000;

/** This helper hashes tokens independently of the auth library storage settings. */
export const ACCOUNT_EXPORT_TOKEN_PREFIX = "account-export-";

const tokenIdentifier = (token: string) =>
  `${ACCOUNT_EXPORT_TOKEN_PREFIX}${createHash("sha256").update(token).digest("hex")}`;

type Verification = { value: string; expiresAt: Date };

export async function issueAccountExportToken(
  adapter: {
    createVerificationValue(data: Verification & { identifier: string }): Promise<unknown>;
  },
  userId: string,
): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await adapter.createVerificationValue({
    identifier: tokenIdentifier(token),
    value: userId,
    expiresAt: new Date(Date.now() + ACCOUNT_EXPORT_TOKEN_MS),
  });
  return token;
}

/** The user the token was issued to, or null. Consuming is atomic, so a token works once. */
export async function consumeAccountExportToken(
  adapter: { consumeVerificationValue(identifier: string): Promise<Verification | null> },
  token: string,
): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const stored = await adapter.consumeVerificationValue(tokenIdentifier(token));
  return stored && stored.expiresAt.getTime() > Date.now() ? stored.value : null;
}
