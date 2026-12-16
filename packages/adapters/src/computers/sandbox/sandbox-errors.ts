import {
  SandboxProviderAccountError,
  SandboxRateLimitError,
  SandboxUnresponsiveError,
} from "@rakazo/adapter-kit";

const SANDBOX_GONE_MESSAGE =
  /probably not running anymore|sandbox [^:]{0,60}not found|sandbox [^:]{0,60}does not exist/i;

const SHELL_MISSING_TARGET = /command not found|no such file|^path .* not found/i;

/** Only provider-specific evidence of sandbox loss permits automatic replacement. */
export function isSandboxGoneError(error: unknown): boolean {
  if (
    isSandboxUnsafeStopError(error) ||
    error instanceof SandboxUnresponsiveError ||
    error instanceof SandboxRateLimitError ||
    error instanceof SandboxProviderAccountError
  )
    return false;
  const message = error instanceof Error ? error.message : String(error);
  if (SHELL_MISSING_TARGET.test(message)) return false;
  if (SANDBOX_GONE_MESSAGE.test(message)) return true;
  const seen = new Set<unknown>();
  for (
    let current: unknown = error;
    current instanceof Error && !seen.has(current);
    current = current.cause
  ) {
    seen.add(current);
    if (current.name === "SandboxNotFoundError") return true;
  }
  return false;
}

const CONNECTION_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

/** Translate known heartbeat transport failures without retrying or hiding unknown failures. */
export function sandboxHeartbeatError(error: unknown): unknown {
  if (error instanceof SandboxUnresponsiveError || error instanceof SandboxRateLimitError)
    return error;
  let rateLimited = false;
  let unavailable = false;
  let gone = false;
  const seen = new Set<unknown>();
  for (
    let current = error;
    current && typeof current === "object" && !seen.has(current) && seen.size < 8;
  ) {
    seen.add(current);
    const value = current as {
      status?: unknown;
      statusCode?: unknown;
      response?: {
        status?: unknown;
      };
      code?: unknown;
      name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const status = value.status ?? value.statusCode ?? value.response?.status;
    if (status === 401 || status === 402 || status === 403)
      return new SandboxProviderAccountError({ cause: error });
    if (status === 429) rateLimited = true;
    if (status === 404) gone = true;
    if (status === 408 || (typeof status === "number" && status >= 500 && status < 600))
      unavailable = true;
    if (
      (typeof value.code === "string" && CONNECTION_CODES.has(value.code)) ||
      value.name === "TimeoutError" ||
      (value.name === "TypeError" && value.message === "fetch failed")
    )
      unavailable = true;
    current = value.cause;
  }
  if (rateLimited) return new SandboxRateLimitError({ cause: error });
  if (unavailable)
    return new SandboxUnresponsiveError("The computer provider did not respond.", { cause: error });
  if (gone) {
    const missing = new Error("Sandbox not found", { cause: error });
    missing.name = "SandboxNotFoundError";
    return missing;
  }
  return error;
}

/** An error `isSandboxGoneError` recognizes, so callers replace the computer. */
export function sandboxNotFoundError(message: string, options?: ErrorOptions): Error {
  const error = new Error(message, options);
  error.name = "SandboxNotFoundError";
  return error;
}

/** An error named `SandboxNotFoundError` itself, such as one `sandboxNotFoundError` made. */
export function isSandboxNotFoundError(error: unknown): boolean {
  return error instanceof Error && error.name === "SandboxNotFoundError";
}

/** A computer whose system cannot start programs, reported as `SandboxDamagedError`. */
export function isSandboxDamagedError(error: unknown): boolean {
  if (isSandboxUnsafeStopError(error)) return false;
  const seen = new Set<Error>();
  for (
    let current: unknown = error;
    current instanceof Error && !seen.has(current);
    current = current.cause
  ) {
    seen.add(current);
    if (current.name === "SandboxDamagedError") return true;
  }
  return false;
}

/** The provider cannot confirm that a command or computer stopped; automatic resume is unsafe. */
export class SandboxUnsafeStopError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "SandboxUnsafeStopError";
  }
}

export function isSandboxUnsafeStopError(error: unknown): boolean {
  const seen = new Set<Error>();
  for (
    let current: unknown = error;
    current instanceof Error && !seen.has(current);
    current = current.cause
  ) {
    seen.add(current);
    if (current.name === "SandboxUnsafeStopError") return true;
  }
  return false;
}
