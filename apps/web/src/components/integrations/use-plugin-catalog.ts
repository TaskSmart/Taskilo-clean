import type { PluginMarketplaceEntry } from "@rakazo/contracts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { authClient } from "../../lib/auth/auth";
import {
  currentSpaceSelectionGeneration,
  rpc,
  selectedSpaceId,
  subscribeSpaceSelection,
} from "../../lib/query/rpc";

type Snapshot = {
  owner: string;
  entries: PluginMarketplaceEntry[];
  loading: boolean;
  failed: boolean;
  unavailable: boolean;
};
export function usePluginCatalog() {
  const session = authClient.useSession();
  const generation = useSyncExternalStore(
    subscribeSpaceSelection,
    currentSpaceSelectionGeneration,
    () => 0,
  );
  const owner = `${session.data?.user.id ?? ""}/${session.data?.session.id ?? ""}/${generation}`;
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const [retry, setRetry] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>({
    owner: "",
    entries: [],
    loading: true,
    failed: false,
    unavailable: false,
  });
  const authenticated = !!session.data && !session.isPending;
  useEffect(() => {
    const controller = new AbortController(),
      spaceId = selectedSpaceId(),
      origin = window.location.origin;
    const current = () =>
      !controller.signal.aborted &&
      currentOwner.current === owner &&
      currentSpaceSelectionGeneration() === generation &&
      selectedSpaceId() === spaceId &&
      window.location.origin === origin;
    setSnapshot({ owner, entries: [], loading: true, failed: false, unavailable: false });
    if (authenticated)
      void rpc.marketplace
        .catalog({ query: "" }, { signal: controller.signal, context: { spaceId } })
        .then((result) => {
          if (current())
            setSnapshot({
              owner,
              entries: result.entries,
              loading: false,
              failed: false,
              unavailable: result.unavailableRegistries.length > 0,
            });
        })
        .catch(() => {
          if (current())
            setSnapshot({ owner, entries: [], loading: false, failed: true, unavailable: false });
        });
    return () => controller.abort();
  }, [owner, generation, authenticated, retry]);
  const visible =
    authenticated && snapshot.owner === owner
      ? snapshot
      : { owner, entries: [], loading: true, failed: false, unavailable: false };
  return { ...visible, reload: () => setRetry((value) => value + 1) };
}
