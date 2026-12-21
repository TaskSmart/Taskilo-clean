import {
  INTEGRATION_CLAIMS_PATH,
  PLUGIN_SUBMISSIONS_PATH,
  TASKILO_SITE_ORIGIN,
} from "@rakazo/contracts";
import { websiteAppOrigin } from "./website-app-origin";

export const SITE_NAME = "Taskilo";

export const SITE_URL = TASKILO_SITE_ORIGIN;

export const SITE_DESCRIPTION =
  "Taskilo is a personal AI companion that remembers what matters, plans your day, and safely gets work done across your apps.";

export const CATALOG_URL =
  "https://rakazo-public.fsn1.your-objectstorage.com/integrations/catalog.json";

export const GITHUB_URL = "https://github.com/TaskSmart/Taskilo-clean";

export const DOWNLOAD_PATH = "/download/";

export const USE_CASES_PATH = "/use-cases/";

const webAppOrigin = websiteAppOrigin({
  configuredUrl: import.meta.env?.PUBLIC_TASKILO_WEB_APP_URL,
  development: import.meta.env?.DEV,
  productionSite: process.env.VERCEL_ENV === "production",
});
const appUrl = (path: string) =>
  webAppOrigin ? new URL(path, webAppOrigin).href : "/app-availability/";

export const WEB_APP_URL = appUrl("/app");

export const PLUGIN_SUBMISSIONS_URL =
  webAppOrigin && new URL(PLUGIN_SUBMISSIONS_PATH, webAppOrigin);

export const INTEGRATION_CLAIMS_URL =
  webAppOrigin && new URL(INTEGRATION_CLAIMS_PATH, webAppOrigin);

export const WEB_APP_AVAILABLE = webAppOrigin !== null;

export const APP_URL = WEB_APP_URL;

export const SIGN_IN_URL = appUrl("/sign-in");

export const SIGN_UP_URL = appUrl("/sign-up");

// Mobile beta enrollment is reviewed manually; public CTAs always lead to a request.
export const IOS_APP_URL = `${DOWNLOAD_PATH}#ios`;

export const ANDROID_APK_URL = `${DOWNLOAD_PATH}#android`;

const downloadBaseUrl =
  import.meta.env?.PUBLIC_TASKILO_DOWNLOAD_BASE_URL?.trim().replace(/\/$/, "") || "/downloads";

export const DOWNLOAD_URLS = {
  mac: `${downloadBaseUrl}/Taskilo-mac-universal.dmg`,
  windows: `${downloadBaseUrl}/Taskilo-windows-x64.exe`,
  linux: `${downloadBaseUrl}/Taskilo-linux-x64.AppImage`,
  android: `${downloadBaseUrl}/taskilo.apk`,
} as const;

export const GITHUB_API_REPO = "https://api.github.com/repos/TaskSmart/Taskilo-clean";

export const DOCS_URL = `${GITHUB_URL}/blob/main/docs/self-host.md`;

export const SELF_HOST_SECRETS_URL = `${GITHUB_URL}/blob/main/docs/self-host-secrets.md`;

export const SELF_HOST_RESTRICTED_URL = `${GITHUB_URL}/blob/main/docs/self-host-restricted-network.md`;

export const SETUP_PROMPT_URL = `${GITHUB_URL}/blob/main/SETUP_PROMPT.md`;

export const SELF_HOST_GUIDE_PATH = "/self-hosted-ai-agent/";

export const PLUGIN_SUBMIT_PATH = "/plugins/submit/";

export const OPENCLAW_ALTERNATIVE_PATH = "/openclaw-alternative/";

export const AFFILIATE_PROGRAM_URL = "https://partners.dub.co/inboxzero/rakazo";

export const CHANGELOG_URL = `${GITHUB_URL}/releases`;

export const TASKSMART_URL = "https://taskilo.ai";

export const LATEST_RELEASE_URL = `${CHANGELOG_URL}/latest`;

export const INBOX_ZERO_URL =
  "https://www.getinboxzero.com/?utm_source=rakazo&utm_medium=website&utm_campaign=footer";

export const X_URL = "https://x.com/rakazobot";

export const DISCORD_URL = "https://discord.gg/RWwKa2Sn7h";
