import { describe, expect, it, vi } from "vitest";
import { localAgentEncryption } from "./safe-storage.js";

function storage(available = true) {
  return {
    isEncryptionAvailable: vi.fn(() => available),
    encryptString: vi.fn((value: string) => Buffer.from(`sealed:${value}`)),
    decryptString: vi.fn((value: Buffer) => value.toString().slice(7)),
  };
}

describe("local-agent OS credential encryption", () => {
  it.each(["darwin", "win32"] as const)(
    "supports %s without the Linux-only backend method",
    (platform) => {
      expect(localAgentEncryption(platform, storage()).available()).toBe(true);
    },
  );

  it.each(["darwin", "win32"] as const)("never queries Linux storage on %s", (platform) => {
    const getSelectedStorageBackend = vi.fn(() => {
      throw new Error("Linux only");
    });
    expect(
      localAgentEncryption(platform, { ...storage(), getSelectedStorageBackend }).available(),
    ).toBe(true);
    expect(getSelectedStorageBackend).not.toHaveBeenCalled();
  });

  it.each(["darwin", "win32", "linux"] as const)(
    "rejects unavailable OS encryption on %s",
    (platform) => {
      expect(localAgentEncryption(platform, storage(false)).available()).toBe(false);
    },
  );

  it.each(["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"] as const)(
    "accepts Linux secret storage %s",
    (backend) => {
      expect(
        localAgentEncryption("linux", {
          ...storage(),
          getSelectedStorageBackend: () => backend,
        }).available(),
      ).toBe(true);
    },
  );

  it.each(["basic_text", "unknown"] as const)("rejects Linux backend %s", (backend) => {
    expect(
      localAgentEncryption("linux", {
        ...storage(),
        getSelectedStorageBackend: () => backend,
      }).available(),
    ).toBe(false);
  });

  it("fails closed when the Linux backend API is missing", () => {
    expect(localAgentEncryption("linux", storage()).available()).toBe(false);
  });

  it("fails closed when checking the OS key store throws", () => {
    expect(
      localAgentEncryption("darwin", {
        ...storage(),
        isEncryptionAvailable: () => {
          throw new Error("Key store unavailable");
        },
      }).available(),
    ).toBe(false);
  });

  it("fails closed when the Linux backend check throws", () => {
    expect(
      localAgentEncryption("linux", {
        ...storage(),
        getSelectedStorageBackend: () => {
          throw new Error("Backend unavailable");
        },
      }).available(),
    ).toBe(false);
  });

  it("rejects unsupported platforms", () => {
    expect(localAgentEncryption("freebsd", storage()).available()).toBe(false);
  });

  it("delegates encryption and decryption to OS storage", () => {
    const native = storage();
    const encryption = localAgentEncryption("darwin", native);
    const encrypted = encryption.encrypt("test credential");
    expect(native.encryptString).toHaveBeenCalledWith("test credential");
    expect(encryption.decrypt(new Uint8Array(encrypted))).toBe("test credential");
    expect(native.decryptString).toHaveBeenCalledWith(Buffer.from(encrypted));
  });
});
