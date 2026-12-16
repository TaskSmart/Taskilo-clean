import { describe, expect, it } from "vitest";
import {
  IntegrationClaimInputSchema,
  PluginSubmissionInputSchema,
  PluginSubmissionReviewSchema,
} from "./integrations/plugins.js";

const plugin = {
  email: "author@example.test",
  name: "Notes",
  logo: "example.test/icon.png",
  source: "https://github.com/example/notes",
  description: "Notes plugin",
  testing: "Tested the notes skill",
  tested: true,
};
describe("public marketplace submissions", () => {
  it("accepts HTTPS and normalizes bare domains", () => {
    expect(PluginSubmissionInputSchema.parse(plugin)).toMatchObject({
      logo: "https://example.test/icon.png",
    });
    expect(
      IntegrationClaimInputSchema.parse({
        claim: "notes",
        email: plugin.email,
        name: "Notes",
        website: "example.test",
      }).website,
    ).toBe("https://example.test");
  });
  it.each([
    "http://example.test",
    "https://user:pass@example.test",
    "javascript:alert(1)",
    "https://example.test:8443/icon",
    "https://example.test\\@private.test",
    "https://example.test/\nicon",
  ])("rejects unsafe public URLs: %s", (logo) => {
    expect(PluginSubmissionInputSchema.safeParse({ ...plugin, logo }).success).toBe(false);
  });
  it("requires tested confirmation, bounded fields and a single-line name", () => {
    for (const change of [
      { tested: false },
      { description: "x".repeat(2001) },
      { name: "Notes\r\nBcc: victim@example.test" },
      { testing: "" },
    ]) {
      expect(PluginSubmissionInputSchema.safeParse({ ...plugin, ...change }).success).toBe(false);
    }
    expect(
      IntegrationClaimInputSchema.safeParse({
        claim: "../admin",
        email: plugin.email,
        name: "Notes",
        website: "example.test",
      }).success,
    ).toBe(false);
  });
  it("requires a rejection reason and prevents arbitrary decisions", () => {
    expect(
      PluginSubmissionReviewSchema.parse({ id: "fixture", revision: 0, decision: "approve" }),
    ).toEqual({
      id: "fixture",
      revision: 0,
      decision: "approve",
    });
    expect(
      PluginSubmissionReviewSchema.safeParse({ id: "fixture", decision: "approve" }).success,
    ).toBe(false);
    expect(
      PluginSubmissionReviewSchema.safeParse({
        id: "fixture",
        revision: 0,
        decision: "reject",
        reason: " ",
      }).success,
    ).toBe(false);
    expect(
      PluginSubmissionReviewSchema.safeParse({ id: "fixture", revision: 0, decision: "publish" })
        .success,
    ).toBe(false);
  });
});
