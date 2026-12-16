import { useEffect } from "react";
import type { InboxSpace } from "../inbox/inbox-spaces";
import type { SearchInboxSession } from "./search-inbox";
import { setSearchInbox } from "./search-inbox";

/** Publish only the owner captured when the saved/live roster was requested. */
export function usePublishSearchInbox(
  inboxSpaces: readonly InboxSpace[],
  owner: SearchInboxSession | null,
) {
  useEffect(() => {
    if (owner) setSearchInbox(inboxSpaces, owner);
  }, [inboxSpaces, owner]);
}
