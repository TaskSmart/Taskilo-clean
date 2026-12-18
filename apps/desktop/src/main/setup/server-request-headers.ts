import type { DesktopSetup } from "@rakazo/contracts";
import { serverHeadersForOrigin } from "@rakazo/contracts";
import type { Session } from "electron";

/** One listener per app session; credentials belong only to the selected app contents. */
export function installServerHeaders(
  session: Pick<Session, "webRequest">,
  setup: () => DesktopSetup | null,
  appContentsId: () => number | undefined,
): void {
  const configuredNames = new Set<string>();
  session.webRequest.onBeforeSendHeaders({ urls: ["<all_urls>"] }, (details, callback) => {
    const current = setup();
    for (const name of Object.keys(current?.headers ?? {})) configuredNames.add(name.toLowerCase());
    const extra = current
      ? serverHeadersForOrigin(details.url, current.serverUrl, current.headers ?? {})
      : {};
    const requestHeaders = { ...details.requestHeaders };
    // Also strip names used by a previous selection and inherited redirect headers.
    for (const name of Object.keys(requestHeaders)) {
      const nativeForward =
        (details.webContentsId === -1 || details.webContentsId === undefined) && !details.frame;
      const configured = Object.entries(extra).find(
        ([key]) => key.toLowerCase() === name.toLowerCase(),
      );
      if (
        configuredNames.has(name.toLowerCase()) &&
        !(nativeForward && configured?.[1] === requestHeaders[name])
      )
        delete requestHeaders[name];
    }
    let trusted = details.resourceType === "mainFrame";
    try {
      trusted ||= Boolean(
        current && new URL(details.frame?.url ?? "").origin === new URL(current.serverUrl).origin,
      );
    } catch {
      /* No trusted app frame. */
    }
    if (details.webContentsId === appContentsId() && trusted) Object.assign(requestHeaders, extra);
    callback({ requestHeaders });
  });
}
