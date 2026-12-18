import type { DesktopPhoneAccessState } from "@rakazo/contracts";
import { isLoopbackHost, normalizeHttpsOrigin, normalizePhoneProxyOrigin } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { fetchAuthCapabilities } from "../auth/auth-capabilities";
import { useQueryUserId } from "../query/query";
import { desktopBridge } from "./desktop";

export function browserPhoneAccess(
  origin: string,
  enabled: boolean,
  configuredOrigin?: string,
): DesktopPhoneAccessState | null {
  const url = new URL(origin);
  const local = isLoopbackHost(url.hostname);
  if (!local && (!enabled || url.protocol !== "https:")) return null;
  // Loopback on the phone points back to the phone. Only use the proxy explicitly
  // configured by this server, never an arbitrary allowed origin or a guessed IP.
  const httpsOrigin = enabled
    ? local
      ? normalizePhoneProxyOrigin(configuredOrigin ?? "")
      : normalizeHttpsOrigin(origin)
    : null;
  return {
    mode: httpsOrigin ? "https" : "off",
    reachableOrigin: httpsOrigin,
    httpsOrigin,
    lanOrigin: null,
    localPort: 0,
  };
}

export function useDesktopPhoneAccess() {
  const userId = useQueryUserId();
  const bridge = desktopBridge()?.phoneAccess;
  const queryKey = [`user:${userId ?? ""}`, "desktopPhoneAccess"];
  const read = useQuery({
    queryKey,
    queryFn: async (): Promise<DesktopPhoneAccessState | null> => {
      const local = await bridge?.state();
      if (local) return local;
      const caps = await fetchAuthCapabilities({ fresh: isLoopbackHost(window.location.hostname) });
      return browserPhoneAccess(
        window.location.origin,
        caps.phonePairing === true,
        caps.phonePairingOrigin,
      );
    },
  });
  return { phoneAccess: read.data ?? null, queryKey, checkingAccess: read.isFetching };
}
