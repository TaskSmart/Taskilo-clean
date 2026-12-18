import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const usesExternalDownloadOrigin = Boolean(
  import.meta.env.PUBLIC_TASKILO_DOWNLOAD_BASE_URL?.trim(),
);
const localDownloadRoots = [
  resolve(process.cwd(), "public", "downloads"),
  resolve(process.cwd(), "apps", "www", "public", "downloads"),
];
const isAvailable = (filename: string) =>
  usesExternalDownloadOrigin ||
  localDownloadRoots.some((directory) => existsSync(join(directory, filename)));

// Both the landing page and download page must respect the signed Mac release gate.
export const downloadAvailability = {
  mac:
    import.meta.env.PUBLIC_TASKILO_MAC_DOWNLOAD_VERIFIED?.trim() === "1" &&
    (usesExternalDownloadOrigin ||
      localDownloadRoots.some(
        (directory) =>
          existsSync(join(directory, "Taskilo-mac-universal.dmg")) &&
          existsSync(join(directory, "Taskilo-mac-universal.dmg.verified")),
      )),
  windows: isAvailable("Taskilo-windows-x64.exe"),
  linux: isAvailable("Taskilo-linux-x64.AppImage"),
  // An APK on the download origin must not bypass invitation-only mobile enrollment.
  android: false,
};
