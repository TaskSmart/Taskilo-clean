/** Explicit local destinations shared by password, passkey/code, SSO and session routing. */
export function signInDestination(next: string | null): string {
  return next === "/integrations/setup" || next === "/admin/plugins" ? next : "/app";
}
