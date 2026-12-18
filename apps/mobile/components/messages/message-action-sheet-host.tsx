import { lazy, Suspense, useEffect } from "react";
import { subscribeApiBase, subscribeSpaceSelection } from "../../lib/api/api";
import { subscribeSessionGeneration } from "../../lib/api/session";
import { isMessageActionSheetAvailable } from "../../lib/messages/message-action-sheet";
import { clearMessageActionSheet } from "../../lib/messages/message-action-sheet-store";

// Load only after checking the binary: importing Compose creates native adapters.
const AndroidMessageActionSheetHost = lazy(() => import("./message-action-sheet-compose"));

export function MessageActionSheetHost() {
  useEffect(() => {
    const subscriptions = [
      subscribeApiBase(clearMessageActionSheet),
      subscribeSpaceSelection(clearMessageActionSheet),
      subscribeSessionGeneration(clearMessageActionSheet),
    ];
    return () => {
      for (const unsubscribe of subscriptions) unsubscribe();
      clearMessageActionSheet();
    };
  }, []);
  if (!isMessageActionSheetAvailable()) return null;
  return (
    <Suspense fallback={null}>
      <AndroidMessageActionSheetHost />
    </Suspense>
  );
}
