import {
  MOBILE_MCP_OAUTH_CALLBACK_URL,
  MOBILE_MEETING_CALENDAR_CALLBACK_URL,
} from "@rakazo/contracts";
import { receiveIncomingShare } from "../lib/composer/incoming-share";
import {
  closeSettingsSheet,
  isSettingsLink,
  linkScreen,
  stripSettingsReturn,
} from "../lib/settings/settings-sheet";

const browserCallbacks = new Set(
  [MOBILE_MCP_OAUTH_CALLBACK_URL, MOBILE_MEETING_CALENDAR_CALLBACK_URL].map(linkScreen),
);

/** Native sharing opens a target picker; ordinary links retain their normal destination. */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  const screen = linkScreen(path);
  const isShare = screen === "expo-sharing";
  receiveIncomingShare(isShare, initial);
  // The in-app browser already handed this to the sign-in that opened it; stay put.
  if (browserCallbacks.has(screen)) return "";
  if (!isSettingsLink(path)) closeSettingsSheet();
  return isShare ? "/share" : stripSettingsReturn(path);
}
