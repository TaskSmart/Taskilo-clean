import { describe, expect, it } from "vitest";
import { websiteAppOrigin } from "./website-app-origin";

describe("website application routing", () => {
  it("keeps the staging site attached to its explicitly configured app", () => {
    expect(websiteAppOrigin({ configuredUrl: "https://staging.taskilo.ai/app" })).toBe(
      "https://staging.taskilo.ai",
    );
  });

  it("keeps production from falling back to staging", () => {
    expect(websiteAppOrigin({ productionSite: true })).toBeNull();
    expect(
      websiteAppOrigin({
        configuredUrl: "https://staging.taskilo.ai/app",
        productionSite: true,
      }),
    ).toBeNull();
    expect(
      websiteAppOrigin({ configuredUrl: "https://app.taskilo.ai", productionSite: true }),
    ).toBe("https://app.taskilo.ai");
  });
});
