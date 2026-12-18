import { existsSync, readFileSync } from "node:fs";
import { normalizeServerUrl } from "./main/setup/setup-config.js";

export type DistributionProfile = { kind: "self-hosted" } | { kind: "managed"; serverUrl: string };

export const SELF_HOSTED_DISTRIBUTION: DistributionProfile = { kind: "self-hosted" };

export function parseDistributionProfile(value: unknown): DistributionProfile | null {
  if (typeof value !== "object" || value === null) return null;
  const { kind, serverUrl } = value as Record<string, unknown>;
  if (kind === "self-hosted") return SELF_HOSTED_DISTRIBUTION;
  if (kind !== "managed" || typeof serverUrl !== "string") return null;
  const normalized = normalizeServerUrl(serverUrl);
  if (normalized === null) return null;
  return { kind: "managed", serverUrl: normalized };
}

/** Missing or invalid build metadata must keep the open-source/self-hosted experience. */
export function readDistributionProfile(file: string): DistributionProfile {
  if (!existsSync(file)) return SELF_HOSTED_DISTRIBUTION;
  const profile = parseDistributionProfile(JSON.parse(readFileSync(file, "utf8")));
  if (profile === null) throw new Error("Invalid desktop distribution profile");
  return profile;
}
