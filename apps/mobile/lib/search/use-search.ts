import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { SearchHit } from "@rakazo/contracts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { captureApiRequestContext } from "../api/api";
import { errorText } from "../api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "../api-request-owner";
import { normalizeSpaceSearchQuery, querySpaceSearch } from "./search";

type SearchState = {
  owner: string;
  query: string;
  hits: SearchHit[];
  loading: boolean;
  error: string | null;
};

export function useSearch(query: string) {
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const [state, setState] = useState<SearchState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const requestKey = normalizeSpaceSearchQuery(query);
  const searchAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    searchAbort.current = abort;
    setState({ owner, query: requestKey, hits: [], error: null, loading: Boolean(requestKey) });
    return () => abort.abort();
  }, [requestKey, attempt, owner]);
  useTimeout(
    () => {
      const abort = searchAbort.current;
      if (!abort) return;
      const current = () => !abort.signal.aborted && owner === mobileRequestOwner();
      const show = (patch: Partial<SearchState>) => {
        if (current())
          setState((previous) =>
            previous?.owner === owner && previous.query === requestKey
              ? { ...previous, ...patch }
              : previous,
          );
      };
      void (async () => {
        const requestContext = await captureApiRequestContext();
        if (!current()) return;
        const hits = await querySpaceSearch(query, {
          signal: abort.signal,
          requestContext,
          skipSpaceAuthRecovery: true,
        });
        show({ hits });
      })()
        .catch((reason: unknown) => show({ error: errorText(reason) }))
        .finally(() => show({ loading: false }));
    },
    requestKey ? 200 : null,
    JSON.stringify([requestKey, attempt, owner]),
  );
  const visible = state?.owner === owner && state.query === requestKey ? state : null;
  return {
    hits: visible?.hits ?? [],
    loading: visible?.loading ?? Boolean(requestKey),
    error: visible?.error ?? null,
    retry: () => setAttempt((value) => value + 1),
  };
}
