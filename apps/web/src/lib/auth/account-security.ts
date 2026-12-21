import { t } from "@lingui/core/macro";
import { accountSecuritySchema, legacyAccountSecurity } from "@rakazo/contracts";
import { readBoundedJsonResponse } from "@rakazo/core";
import { authErrorText } from "../query/user-error";

export async function fetchAccountSecurity(signal?: AbortSignal) {
  const response = await fetch("/api/auth/account-security", {
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(8_000)])
      : AbortSignal.timeout(8_000),
  });
  // Electron ships this client independently of the connected API version.
  if (response.status === 404) return legacyAccountSecurity;
  if (!response.ok) throw new Error(t`Could not load sign-in options`);
  try {
    return accountSecuritySchema.parse(await readBoundedJsonResponse<unknown>(response, 64 * 1024));
  } catch {
    throw new Error(t`Could not load sign-in options`);
  }
}

export const requestAccountDeletionCode = () => postAuth("/request-account-deletion");

async function identityPost(path: string, body: object, signal: AbortSignal) {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    credentials: "include",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
  });
  if (!response.ok) {
    let result: unknown;
    try {
      result = await readBoundedJsonResponse<unknown>(response, 64 * 1024);
    } catch {
      // Gateways may return HTML or an empty body.
    }
    throw new Error(authErrorText(result, t`Could not continue`));
  }
}

export function confirmIdentity(
  proof: { password: string } | { code: string },
  signal: AbortSignal,
) {
  return identityPost("confirm-identity", proof, signal);
}

export function requestIdentityCode(signal: AbortSignal) {
  return identityPost("request-identity-code", {}, signal);
}

async function postAuth(path: string, body?: Record<string, string>) {
  const response = await fetch(`/api/auth${path}`, {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    ...(body
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
  if (!response.ok) {
    let error: unknown;
    try {
      error = await readBoundedJsonResponse<unknown>(response, 64 * 1024);
    } catch {
      // Gateways may return HTML or an empty body.
    }
    throw new Error(authErrorText(error, t`Could not continue`));
  }
}
