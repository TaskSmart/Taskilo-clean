import { currentApiBase, currentSpaceSelectionGeneration, selectedSpaceId } from "./api/api";
import { currentSessionGeneration } from "./api/session";
export function composerOfferScope(target: { botId: string } | { groupId: string }): string {
  return JSON.stringify([
    currentApiBase(),
    currentSessionGeneration(),
    currentSpaceSelectionGeneration(),
    selectedSpaceId(),
    "botId" in target ? `bot:${target.botId}` : `group:${target.groupId}`,
  ]);
}
