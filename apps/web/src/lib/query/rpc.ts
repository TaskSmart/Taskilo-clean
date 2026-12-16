import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { AppContract, ProductEvent } from "@rakazo/contracts";
import { CLIENT_BUILD_HEADER, formatClientBuild } from "@rakazo/contracts";

import { displayIdentityEvent, displayIdentityResult } from "@rakazo/core";

import { identityLabels } from "@rakazo/i18n/identity-display";

import { clientCorrelationHeaders, responseCorrelation } from "@rakazo/logging/monitoring";

import { authClient } from "../auth/auth";

import { i18n } from "../locale/i18n";

import { CLIENT_BUILD } from "../platform/client-build";

import { reportClientError } from "../platform/monitoring";

const SPACE_STORAGE_KEY = "rakazo:space-id";

let spaceSelectionGeneration = 0;

const spaceSelectionListeners = new Set<() => void>();

function spaceSelectionChanged() {
  spaceSelectionGeneration += 1;
  for (const listener of spaceSelectionListeners) listener();
  window.dispatchEvent?.(new Event(SPACE_SELECTED_EVENT));
}

export function currentSpaceSelectionGeneration() {
  return spaceSelectionGeneration;
}

function storageSelectionChanged(event: StorageEvent) {
  if (event.key === SPACE_STORAGE_KEY || event.key === null) spaceSelectionChanged();
}

export function subscribeSpaceSelection(listener: () => void) {
  spaceSelectionListeners.add(listener);
  if (spaceSelectionListeners.size === 1)
    window.addEventListener("storage", storageSelectionChanged);
  return () => {
    spaceSelectionListeners.delete(listener);
    if (spaceSelectionListeners.size === 0)
      window.removeEventListener("storage", storageSelectionChanged);
  };
}

export const ORGANIZATION_SPACES_STORAGE_KEY = "rakazo:org-spaces";

type RpcClientContext = {
  spaceId?: string | null;
  /** Finish the call even if the page is closing. */
  keepalive?: boolean;
};

export function selectedSpaceId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(SPACE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Fired after the selected Space changes, so per-organization state (billing) can reload. */
export const SPACE_SELECTED_EVENT = "rakazo:space-selected";

export function selectSpace(id: string): boolean {
  const previous = selectedSpaceId();
  try {
    window.localStorage.setItem(SPACE_STORAGE_KEY, id);
    if (previous !== id) spaceSelectionChanged();
    return true;
  } catch {
    try {
      // Write failed but the desired selection is already durable — treat as success.
      return window.localStorage.getItem(SPACE_STORAGE_KEY) === id;
    } catch {
      return false;
    }
  }
}

export function clearSpaceSelection(): void {
  const previous = selectedSpaceId();
  try {
    window.localStorage.removeItem(ORGANIZATION_SPACES_STORAGE_KEY);
    window.localStorage.removeItem(SPACE_STORAGE_KEY);
    if (previous !== null) spaceSelectionChanged();
  } catch {
    // Ignore storage failures on sign-out / reset paths.
  }
}

/** Adds `x-rakazo-space-id` when a space is selected. */
export function withSpaceHeaders(
  init?: HeadersInit,
  spaceId: string | null = selectedSpaceId(),
): Headers {
  const headers = new Headers(init);
  if (spaceId) headers.set("x-rakazo-space-id", spaceId);
  else headers.delete("x-rakazo-space-id");
  return headers;
}

const responseListeners = new Set<(response: Response) => void>();

/** Every API reply, for the build handshake; RPC callers still get their own result. */
export function onRpcResponse(listener: (response: Response) => void): () => void {
  responseListeners.add(listener);
  return () => {
    responseListeners.delete(listener);
  };
}

const link = new RPCLink<RpcClientContext>({
  url: () =>
    typeof window === "undefined" ? "http://127.0.0.1:5173/rpc" : `${window.location.origin}/rpc`,
  fetch: async (input, init, options) => {
    const request = new Request(input, init);
    const spaceId =
      options.context.spaceId === undefined ? selectedSpaceId() : options.context.spaceId;
    const correlation = clientCorrelationHeaders();
    const headers = withSpaceHeaders(request.headers, spaceId);
    if (CLIENT_BUILD) headers.set(CLIENT_BUILD_HEADER, formatClientBuild("web", CLIENT_BUILD));
    for (const [key, value] of Object.entries(correlation)) headers.set(key, value);
    let response: Response;
    try {
      response = await fetch(request, {
        headers,
        credentials: "include",
        keepalive: options.context.keepalive,
        // Keep cancellation attached directly to fetch rather than only a cloned Request.
        signal: options.signal,
      });
    } catch (error) {
      if (!options.signal?.aborted)
        reportClientError(error, "rpc.transport", responseCorrelation(new Headers(correlation)));
      throw error;
    }
    // Server exceptions are reported by the API; do not report every HTTP failure twice.
    recheckSessionOnUnauthorized(response.status);
    if (response.status === 401 && spaceId && spaceId === selectedSpaceId())
      void leaveUnavailableSpace(spaceId);
    for (const listener of responseListeners) listener(response);
    return response;
  },
});

/**
 * A 401 means the session behind the app's last known user may be gone, but Better Auth only
 * rechecks it on focus or a timer, so a backgrounded window would keep its stale user (and every
 * screen that polls) indefinitely. Recheck now: a signed-out answer routes to sign-in.
 */
export function recheckSessionOnUnauthorized(status: number): void {
  if (status === 401) authClient.$store.notify("$sessionSignal");
}

let leavingSpace: Promise<void> | null = null;

/**
 * The server answers 401 when the selected space is no longer one of the user's, for instance
 * after they are removed from it, and every request would keep failing. Ask without a space which
 * spaces the user has in any organization; if the selected one is not among them, reload into
 * their default space.
 */
export function leaveUnavailableSpace(spaceId: string): Promise<void> {
  leavingSpace ??= (async () => {
    try {
      const { organizations } = await rpc.organizations.list(undefined, {
        context: { spaceId: null },
      });
      if (
        organizations.some((organization) => organization.spaceIds.includes(spaceId)) ||
        selectedSpaceId() !== spaceId
      )
        return;
      try {
        window.localStorage.removeItem(SPACE_STORAGE_KEY);
      } catch {
        // A reload would keep asking for the same unavailable Space.
        return;
      }
      window.location.reload();
    } catch {
      // Signed out or unreachable: leave the selection for the next request to try again.
    } finally {
      leavingSpace = null;
    }
  })();
  return leavingSpace;
}

export type RpcClient = ContractRouterClient<AppContract, RpcClientContext>;

const displayLink = {
  call: async (...args: Parameters<typeof link.call>) => {
    const [path, input, options] = args;
    const result = await link.call(path, input, options);
    if (path.join("/") === "threads/subscribe") {
      return (async function* () {
        for await (const event of result as AsyncIterable<ProductEvent>) {
          yield displayIdentityEvent(event, identityLabels());
        }
      })();
    }
    // Bootstrap can be prefetched before the locale catalog is ready. Its consumer projects it.
    return i18n.locale ? displayIdentityResult(path, result, identityLabels()) : result;
  },
};

export const rpc: RpcClient = createORPCClient(displayLink);

/** A query stays bound to the Space that created its cache key. */
export function createSpaceRpc(
  spaceId: string | null,
  owner: {
    origin?: string;
    getSignal?: () => AbortSignal;
    isCurrent?: () => boolean;
  } = {},
) {
  // Normal shell calls share the main transport, including build headers, cancellation,
  // session revalidation and Space recovery. Pinned owners keep their own origin and lifetime.
  if (!owner.origin && !owner.getSignal && !owner.isCurrent) {
    return createORPCClient<RpcClient>({
      call: (path, input, options) =>
        displayLink.call(path, input, {
          ...options,
          context: {
            ...options.context,
            spaceId: options.context.spaceId === undefined ? spaceId : options.context.spaceId,
          },
        }),
    });
  }
  return createORPCClient<ContractRouterClient<AppContract, RpcClientContext>>(
    new RPCLink<RpcClientContext>({
      url: () => `${owner.origin ?? window.location.origin}/rpc`,
      fetch: async (input, init) => {
        const lifetime = owner.getSignal?.();
        const assertCurrent = () => {
          if (lifetime?.aborted || owner.isCurrent?.() === false)
            throw new DOMException("Request owner changed", "AbortError");
        };
        assertCurrent();
        const request = new Request(input, init);
        const response = await fetch(request, {
          headers: withSpaceHeaders(request.headers, spaceId),
          credentials: "include",
          signal: lifetime ? AbortSignal.any([request.signal, lifetime]) : request.signal,
        });
        assertCurrent();
        return response;
      },
    }),
  );
}

const spaceClients = new Map<string, RpcClient>();

/** Reuse a client for settings without changing the selected space. */
export function rpcForSpace(spaceId: string): RpcClient {
  let client = spaceClients.get(spaceId);
  if (!client) {
    client = createSpaceRpc(spaceId);
    spaceClients.set(spaceId, client);
  }
  return client;
}
