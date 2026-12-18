import { describe, expect, it } from "vitest";
import { errorStatus, isRetryableError } from "./retry-policy.js";

const withStatus = (status: number) => Object.assign(new Error("failed"), { status });

describe("retry policy", () => {
  it("retries failures without a response", () => {
    expect(isRetryableError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isRetryableError(new Error("Request timed out"))).toBe(true);
    expect(isRetryableError(undefined)).toBe(true);
  });

  it("retries server errors, rate limits, and request timeouts", () => {
    for (const status of [503, 429, 408]) {
      expect(isRetryableError(withStatus(status))).toBe(true);
    }
  });

  it("stops on every other client error", () => {
    for (const status of [401, 404, 426]) {
      expect(isRetryableError(withStatus(status))).toBe(false);
    }
  });

  it("reads only integer statuses", () => {
    expect(errorStatus({ status: 404 })).toBe(404);
    expect(errorStatus({ status: "404" })).toBeUndefined();
    expect(errorStatus(null)).toBeUndefined();
  });
});
