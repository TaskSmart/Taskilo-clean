import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const STAGING_ORIGIN = "https://staging.taskilo.ai";

describe("managed desktop distribution configuration", () => {
  it("opens the shared staging account service during managed development", () => {
    const pkg = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8"),
    ) as { scripts: Record<string, string> };

    expect(pkg.scripts["dev:managed"]).toContain(`TASKILO_MANAGED_SERVER_URL=${STAGING_ORIGIN}`);
    expect(pkg.scripts["preview:staging:mac"]).toContain(
      `TASKILO_MANAGED_SERVER_URL=${STAGING_ORIGIN}`,
    );
    expect(pkg.scripts["preview:staging:mac"]).toContain("out/unsigned-staging-preview");
    expect(pkg.scripts["preview:staging:mac"]).toContain("-c.mac.notarize=false");
    expect(pkg.scripts["release:staging:mac"]).toBeUndefined();
  });
});
