import { secureHttpOrigin } from "./network-host.js";

export const TASKILO_SITE_ORIGIN = "https://taskilo.ai";
export const TASKILO_STAGING_ORIGIN = "https://staging.taskilo.ai";

/** Staging serves its own website. The production app and website use separate origins. */
export function taskiloWebsiteOrigin(appUrl?: string): string {
  return secureHttpOrigin(appUrl) === TASKILO_STAGING_ORIGIN
    ? TASKILO_STAGING_ORIGIN
    : TASKILO_SITE_ORIGIN;
}

export function mobileDownloadUrl(platform: "ios" | "android", appUrl?: string): string {
  return new URL(`/download/#${platform}`, taskiloWebsiteOrigin(appUrl)).href;
}
