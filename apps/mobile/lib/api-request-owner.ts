import {
  currentApiBase,
  currentApiEndpointGeneration,
  currentSpaceSelectionGeneration,
  selectedSpaceId,
  subscribeApiBase,
  subscribeSpaceSelection,
} from "./api/api";
import { currentSessionGeneration, subscribeSessionGeneration } from "./api/session";

/** Mobile results and queued requests belong to one server, login and Space selection. */
export function mobileRequestOwner(): string {
  return JSON.stringify([
    currentApiBase(),
    currentApiEndpointGeneration(),
    currentSessionGeneration(),
    currentSpaceSelectionGeneration(),
    selectedSpaceId(),
  ]);
}
export function subscribeMobileRequestOwner(listener: () => void): () => void {
  const unsubscribes = [
    subscribeApiBase(listener),
    subscribeSpaceSelection(listener),
    subscribeSessionGeneration(listener),
  ];
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
