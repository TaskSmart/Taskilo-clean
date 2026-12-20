import { createHash, createHmac, generateKeySync } from "node:crypto";

/** Each cache has its own ephemeral MAC key. Tags cannot be correlated across cache instances. */
export function createCredentialTagger() {
  const key = generateKeySync("hmac", { length: 256 });
  return (value: string) => createHmac("sha256", key).update(value).digest("hex");
}

/** Stable identifiers for persisted records and lookups shared by multiple processes. */
export function credentialDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
