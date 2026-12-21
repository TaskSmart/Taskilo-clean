import { createHmac, generateKeySync, hash } from "node:crypto";

/** Each cache has its own ephemeral MAC key. Tags cannot be correlated across cache instances. */
export function createCredentialTagger() {
  const key = generateKeySync("hmac", { length: 256 });
  return (value: string) => createHmac("sha256", key).update(value).digest("hex");
}

/** Stable identifiers for issued tokens and record IDs across processes. Never use for passwords. */
export function credentialDigest(value: string): string {
  return hash("sha256", value, "hex");
}
