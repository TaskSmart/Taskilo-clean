import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const STAGING_ORIGIN = "https://staging.taskilo.ai";
const mobileRoot = path.resolve(import.meta.dirname, "..");

describe("managed mobile distribution configuration", () => {
  const eas = JSON.parse(readFileSync(path.join(mobileRoot, "eas.json"), "utf8")) as {
    build: Record<string, { env?: Record<string, string>; extends?: string }>;
    submit: Record<string, { ios?: { ascAppId?: string } }>;
  };

  it("uses a managed staging API for internal builds and loads the production API from EAS", () => {
    expect(eas.build["managed-preview"]?.env).toMatchObject({
      EXPO_PUBLIC_TASKILO_DISTRIBUTION: "managed",
      EXPO_PUBLIC_API_URL: STAGING_ORIGIN,
    });
    expect(eas.build.production?.env).toMatchObject({
      EXPO_PUBLIC_TASKILO_DISTRIBUTION: "managed",
    });
    expect(eas.build.production?.env).not.toHaveProperty("EXPO_PUBLIC_API_URL");
    expect(eas.build["managed-production"]).toMatchObject({ extends: "production" });
  });

  it("keeps App Store submission IDs out of the checked-in profiles", () => {
    for (const profile of Object.values(eas.submit)) {
      expect(profile.ios?.ascAppId).toBeUndefined();
    }
  });

  it("uses the same service for local managed-device testing", () => {
    const pkg = JSON.parse(readFileSync(path.join(mobileRoot, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["start:managed"]).toContain(`EXPO_PUBLIC_API_URL=${STAGING_ORIGIN}`);
  });
});
