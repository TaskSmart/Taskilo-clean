import {
  isSandboxProviderOutage,
  SandboxProviderAccountError,
  SandboxRateLimitError,
  SandboxUnresponsiveError,
} from "@rakazo/adapter-kit";
import { describe, expect, it } from "vitest";
import { isSandboxGoneError, sandboxHeartbeatError } from "./computers/sandbox/sandbox-errors.js";

describe("sandbox heartbeat failures", () => {
  it.each([408, 500, 502, 503, 504])("recognizes temporary HTTP %s", (status) => {
    const cause = Object.assign(new Error("synthetic provider failure"), { status });
    expect(sandboxHeartbeatError(cause)).toBeInstanceOf(SandboxUnresponsiveError);
    expect(sandboxHeartbeatError(cause)).toMatchObject({ cause });
    expect(isSandboxProviderOutage(sandboxHeartbeatError(cause))).toBe(true);
  });

  it.each([401, 402, 403])("keeps account HTTP %s visible and neutral", (status) => {
    const cause = new Error("synthetic private account detail");
    Object.assign(cause, { response: { status } });
    const error = sandboxHeartbeatError(cause);
    expect(error).toBeInstanceOf(SandboxProviderAccountError);
    expect(error).toMatchObject({ cause });
    expect((error as Error).message).not.toContain("private account detail");
    expect(isSandboxProviderOutage(error)).toBe(false);
  });

  it("retains rate-limit identity and a safe retry hint", () => {
    expect(sandboxHeartbeatError({ statusCode: 429 })).toBeInstanceOf(SandboxRateLimitError);
    const error = new SandboxRateLimitError({ retryAfterMs: 1_000 });
    expect(sandboxHeartbeatError(error)).toBe(error);
    expect(error.retryAfterMs).toBe(1_000);
    expect(isSandboxProviderOutage(error)).toBe(true);
  });

  it.each(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "UND_ERR_SOCKET"])(
    "recognizes nested transport %s",
    (code) => {
      expect(
        sandboxHeartbeatError(new Error("request failed", { cause: { code } })),
      ).toBeInstanceOf(SandboxUnresponsiveError);
    },
  );

  it("recognizes native timeout and fetch failures", () => {
    expect(sandboxHeartbeatError(new DOMException("timeout", "TimeoutError"))).toBeInstanceOf(
      SandboxUnresponsiveError,
    );
    expect(sandboxHeartbeatError(new TypeError("fetch failed"))).toBeInstanceOf(
      SandboxUnresponsiveError,
    );
  });

  it("preserves gone identity without treating missing files as gone", () => {
    expect(isSandboxGoneError(sandboxHeartbeatError({ status: 404 }))).toBe(true);
    expect(isSandboxGoneError(new Error("No such file"))).toBe(false);
    expect(isSandboxGoneError(new Error("command not found"))).toBe(false);
  });

  it.each([400, 409, 422])("does not hide unexpected HTTP %s", (status) => {
    const error = Object.assign(new Error("unexpected failure"), { status });
    expect(sandboxHeartbeatError(error)).toBe(error);
    expect(isSandboxProviderOutage(error)).toBe(false);
  });

  it("preserves unknown errors and terminates cyclic causes", () => {
    const error = new TypeError("implementation failure");
    error.cause = error;
    expect(sandboxHeartbeatError(error)).toBe(error);
    expect(isSandboxGoneError(error)).toBe(false);
  });

  it("does not let an outage wrapper hide a nested account refusal", () => {
    const error = Object.assign(new Error("temporary", { cause: { status: 403 } }), {
      status: 503,
    });
    expect(sandboxHeartbeatError(error)).toBeInstanceOf(SandboxProviderAccountError);
  });

  it("does not replace a computer on uncertain outage or account evidence", () => {
    const missing = Object.assign(new Error("sandbox not found"), {
      status: 404,
      name: "SandboxNotFoundError",
    });
    for (const status of [401, 429, 503]) {
      const error = sandboxHeartbeatError(
        Object.assign(new Error("request failed", { cause: missing }), { status }),
      );
      expect(isSandboxGoneError(error)).toBe(false);
    }
  });
});
