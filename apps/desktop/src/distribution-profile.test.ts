import { describe, expect, it } from "vitest";
import { parseDistributionProfile } from "./distribution-profile.js";

describe("desktop distribution profile", () => {
  it("accepts a managed HTTPS origin", () => {
    expect(
      parseDistributionProfile({ kind: "managed", serverUrl: "https://staging.example.com/path" }),
    ).toEqual({ kind: "managed", serverUrl: "https://staging.example.com" });
  });

  it("accepts the explicit self-hosted profile", () => {
    expect(parseDistributionProfile({ kind: "self-hosted" })).toEqual({ kind: "self-hosted" });
  });

  it("rejects invalid or insecure managed origins", () => {
    expect(
      parseDistributionProfile({ kind: "managed", serverUrl: "http://public.example.com" }),
    ).toBeNull();
    expect(parseDistributionProfile({ kind: "managed" })).toBeNull();
    expect(parseDistributionProfile(null)).toBeNull();
  });
});
