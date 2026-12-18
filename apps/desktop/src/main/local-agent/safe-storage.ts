import type { SafeStorage } from "electron";
import type { LocalAgentEncryptedStorage } from "./coordinator.js";

type CredentialStorage = Pick<
  SafeStorage,
  "isEncryptionAvailable" | "encryptString" | "decryptString"
> &
  Partial<Pick<SafeStorage, "getSelectedStorageBackend">>;

/** Keep OS credentials encrypted without calling Linux-only APIs on Mac or Windows. */
export function localAgentEncryption(
  platform: NodeJS.Platform,
  storage: CredentialStorage,
): LocalAgentEncryptedStorage {
  return {
    available: () => {
      try {
        if (!storage.isEncryptionAvailable()) return false;
        if (platform === "darwin" || platform === "win32") return true;
        if (platform !== "linux") return false;
        // Linux may report encryption available while using an insecure fallback.
        const backend = storage.getSelectedStorageBackend?.();
        return (
          backend === "gnome_libsecret" ||
          backend === "kwallet" ||
          backend === "kwallet5" ||
          backend === "kwallet6"
        );
      } catch {
        return false;
      }
    },
    encrypt: (value) => storage.encryptString(value),
    decrypt: (value) => storage.decryptString(Buffer.from(value)),
  };
}
