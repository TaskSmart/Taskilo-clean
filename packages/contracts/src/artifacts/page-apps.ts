/** A browser window name the desktop sends to the system browser. */
export const PAGE_WEB_APP_WINDOW = "rakazo-page-web-app";
export const PAGE_WEB_APP_SPACE_PARAM = "space";

export function pageWebAppPath(pageId: string): string {
  return `/page/${encodeURIComponent(pageId)}`;
}

function inSpace(path: string, spaceId: string | null): string {
  return spaceId ? `${path}?${PAGE_WEB_APP_SPACE_PARAM}=${encodeURIComponent(spaceId)}` : path;
}

export function pageWebAppUrl(pageId: string, spaceId: string | null): string {
  return inSpace(pageWebAppPath(pageId), spaceId);
}

export function pageWebAppManifestUrl(pageId: string, spaceId: string | null): string {
  return inSpace(`/api/v1/pages/${encodeURIComponent(pageId)}/app.webmanifest`, spaceId);
}
