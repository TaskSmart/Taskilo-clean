import { parseServerHeaders, serverHeadersForOrigin } from "@rakazo/contracts";
import * as SecureStore from "expo-secure-store";

const SERVER_HEADERS_KEY = "rakazo.server_headers";
let saved: { apiBase: string; headers: Record<string, string> } | null = null;
let generation = 0;
let writes = Promise.resolve();

export function serverHeaders(apiBase: string): Record<string, string> {
  return saved?.apiBase === apiBase ? { ...saved.headers } : {};
}
export function serverHeadersForUrl(url: string, apiBase: string): Record<string, string> {
  return serverHeadersForOrigin(url, apiBase, serverHeaders(apiBase));
}

export async function loadServerHeaders(apiBase: string): Promise<void> {
  const mine = ++generation;
  let next: typeof saved = null;
  try {
    const text = await SecureStore.getItemAsync(SERVER_HEADERS_KEY);
    if (text) {
      const value = JSON.parse(text) as { apiBase?: unknown; headers?: unknown };
      const headers = parseServerHeaders(value.headers);
      if (
        value.apiBase === apiBase &&
        headers &&
        Object.keys(serverHeadersForOrigin(apiBase, apiBase, headers)).length ===
          Object.keys(headers).length
      )
        next = { apiBase, headers };
    }
  } catch {
    /* Missing or damaged storage sends no headers. */
  }
  if (mine === generation) saved = next;
}

/** Cache changes only after secure storage commits; stale loads cannot overwrite a save. */
export function saveServerHeaders(apiBase: string, input: unknown): Promise<boolean> {
  const parsed = parseServerHeaders(input);
  if (
    !parsed ||
    Object.keys(serverHeadersForOrigin(apiBase, apiBase, parsed)).length !==
      Object.keys(parsed).length
  )
    return Promise.resolve(false);
  const headers = { ...parsed };
  ++generation;
  const save = async () => {
    try {
      if (Object.keys(headers).length)
        await SecureStore.setItemAsync(SERVER_HEADERS_KEY, JSON.stringify({ apiBase, headers }));
      else await SecureStore.deleteItemAsync(SERVER_HEADERS_KEY);
      ++generation;
      saved = Object.keys(headers).length ? { apiBase, headers } : null;
      return true;
    } catch {
      ++generation;
      return false;
    }
  };
  const result = writes.then(save, save);
  writes = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** Server requests never replay credentials, session tokens or bodies through a redirect. */
export function fetchServer(
  input: Parameters<typeof fetch>[0],
  init: RequestInit,
  apiBase: string,
  fetchImpl: typeof fetch = fetch,
): ReturnType<typeof fetch> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init.headers);
  const scoped = serverHeadersForUrl(url, apiBase);
  // Captured auth headers may already contain access credentials.
  if (!Object.keys(scoped).length)
    for (const name of Object.keys(serverHeaders(apiBase))) headers.delete(name);
  for (const [name, value] of Object.entries(scoped))
    if (!headers.has(name)) headers.set(name, value);
  return fetchImpl(input, {
    ...init,
    headers: Object.fromEntries(headers.entries()),
    redirect: "error",
  });
}
