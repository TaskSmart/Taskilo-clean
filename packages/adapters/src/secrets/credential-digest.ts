import { createHash, createHmac, randomBytes } from "node:crypto";

const cacheKey = randomBytes(32);

/** Compare secrets inside this process without leaving a reusable verifier in a cache. */
export function cachedCredentialFingerprint(value: string): string {
  return createHmac("sha256", cacheKey).update(value).digest("hex");
}

/** Stable identifiers for persisted records and lookups shared by multiple processes. */
export function credentialDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
