import { deferred } from "@rakazo/core/test-async";
import { beforeEach, expect, it, vi } from "vitest";
import {
  accountArchiveAvailable,
  downloadAccountArchive,
  releasePickedAccountArchive,
  uploadAccountArchive,
} from "./account-archive";

const mocks = vi.hoisted(() => ({
  available: true,
  reserveTransfer: vi.fn(),
  downloadArchive: vi.fn(),
  uploadArchive: vi.fn(),
  cancelTransfer: vi.fn(),
  releaseTransfer: vi.fn(),
  deleteFile: vi.fn(),
  fileUri: "",
}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: () => (mocks.available ? mocks : null),
}));
vi.mock("./i18n/i18n", () => ({ t: (text: string) => text }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: class {
    exists = true;
    constructor(uri: string) {
      mocks.fileUri = uri;
    }
    delete() {
      mocks.deleteFile();
    }
  },
}));
const context = () => ({
  apiBase: "https://one.example.test",
  headers: {
    authorization: "Bearer synthetic",
    "x-rakazo-space-id": "space-a",
    "X-Access-Key": "proxy-secret",
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.available = true;
  mocks.fileUri = "";
  mocks.reserveTransfer.mockReturnValue("reservation");
  mocks.downloadArchive.mockResolvedValue({ status: 200, uri: "file:///cache/export.zip" });
  mocks.uploadArchive.mockResolvedValue({ status: 200 });
});

it("removes only the picker's cache copy after use", () => {
  releasePickedAccountArchive("file:///cache/DocumentPicker/copy.zip");
  expect(mocks.fileUri).toBe("file:///cache/DocumentPicker/copy.zip");
  expect(mocks.deleteFile).toHaveBeenCalledOnce();
});
it.each([
  "file:///documents/original.zip",
  "file:///cache/../documents/original.zip",
  "file:///cache-other/file.zip",
  "https://example.test/file.zip",
  "file://other/cache/file.zip",
])("does not delete an original or unrelated document: %s", (uri) => {
  releasePickedAccountArchive(uri);
  expect(mocks.deleteFile).not.toHaveBeenCalled();
});
it("keeps picker cleanup failures from changing the imported result", () => {
  mocks.deleteFile.mockImplementation(() => {
    throw new Error("Cache busy");
  });
  expect(() => releasePickedAccountArchive("file:///cache/copy.zip")).not.toThrow();
});
it("holds a completed native download until the share consumer releases it", async () => {
  const controller = new AbortController();
  const original = context();
  const lease = await downloadAccountArchive(original, "one-use token", {
    signal: controller.signal,
    isCurrent: () => true,
  });
  original.headers["X-Access-Key"] = "later-value";
  expect(mocks.downloadArchive).toHaveBeenCalledWith(
    "reservation",
    "https://one.example.test/api/account/export?token=one-use%20token",
    { ...original.headers, "X-Access-Key": "proxy-secret" },
  );
  expect(mocks.releaseTransfer).not.toHaveBeenCalled();
  controller.abort();
  expect(mocks.cancelTransfer).not.toHaveBeenCalled();
  lease.release();
  lease.release();
  expect(mocks.releaseTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
});
it("uploads only a native file URI with captured credentials", async () => {
  await uploadAccountArchive(context(), "file:///cache/picked.zip", {
    signal: new AbortController().signal,
    isCurrent: () => true,
  });
  expect(mocks.uploadArchive).toHaveBeenCalledWith(
    "reservation",
    "https://one.example.test/api/account/import",
    "file:///cache/picked.zip",
    context().headers,
  );
  expect(mocks.releaseTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
});
it.each(["aborted", "stale"])(
  "does not reserve or enqueue a transfer for an %s owner",
  async (reason) => {
    const controller = new AbortController();
    if (reason === "aborted") controller.abort();
    await expect(
      uploadAccountArchive(context(), "file:///cache/file.zip", {
        signal: controller.signal,
        isCurrent: () => reason !== "stale",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.reserveTransfer).not.toHaveBeenCalled();
  },
);
it("cancels a reservation when abort races asynchronous startup", async () => {
  const controller = new AbortController();
  mocks.reserveTransfer.mockImplementation(() => {
    controller.abort();
    return "reservation";
  });
  await expect(
    downloadAccountArchive(context(), "token", {
      signal: controller.signal,
      isCurrent: () => true,
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(mocks.cancelTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
  expect(mocks.releaseTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
  expect(mocks.downloadArchive).not.toHaveBeenCalled();
});
it("cancels active native IO and releases a late result", async () => {
  const result = deferred<{ status: number; uri: string }>();
  mocks.downloadArchive.mockReturnValue(result.promise);
  const controller = new AbortController();
  const promise = downloadAccountArchive(context(), "token", {
    signal: controller.signal,
    isCurrent: () => true,
  });
  const rejected = expect(promise).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  expect(mocks.cancelTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
  result.resolve({ status: 200, uri: "file:///cache/export.zip" });
  await rejected;
  expect(mocks.releaseTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
});
it("releases a response that belongs to a changed account without returning its file", async () => {
  let current = true;
  const result = deferred<{ status: number; uri: string }>();
  mocks.downloadArchive.mockReturnValue(result.promise);
  const promise = downloadAccountArchive(context(), "token", {
    signal: new AbortController().signal,
    isCurrent: () => current,
  });
  current = false;
  result.resolve({ status: 200, uri: "file:///cache/export.zip" });
  await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  expect(mocks.releaseTransfer).toHaveBeenCalledOnce();
});
it("fails explicitly when the native module is absent", async () => {
  mocks.available = false;
  expect(accountArchiveAvailable()).toBe(false);
  await expect(
    uploadAccountArchive(context(), "file:///cache/file.zip", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).rejects.toThrow("Update the app");
  expect(mocks.reserveTransfer).not.toHaveBeenCalled();
});
it.each([
  { status: 0 },
  { status: 600 },
  { status: 200, body: "x".repeat(65537) },
  { status: 200, uri: "https://elsewhere.test/file.zip" },
  { status: 200 },
  { status: 503, body: "<html>gateway</html>" },
  { status: 307 },
])("rejects malformed or unsuccessful native download results %#", async (response) => {
  mocks.downloadArchive.mockResolvedValue(response);
  await expect(
    downloadAccountArchive(context(), "token", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).rejects.toThrow("Could not continue");
  expect(mocks.releaseTransfer).toHaveBeenCalledExactlyOnceWith("reservation");
});
it("preserves the server's cleanup-pending response and never replays an import", async () => {
  mocks.uploadArchive.mockResolvedValue({
    status: 503,
    body: JSON.stringify({
      error: "The import failed. Cleanup is pending for one or more imported Spaces.",
      cleanupPending: true,
    }),
  });
  await expect(
    uploadAccountArchive(context(), "file:///cache/file.zip", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).rejects.toThrow("Cleanup is pending");
  expect(mocks.uploadArchive).toHaveBeenCalledOnce();
});
it("does not turn a committed import into a failure when local release fails", async () => {
  mocks.releaseTransfer.mockImplementation(() => {
    throw new Error("Could not remove cache file");
  });
  await expect(
    uploadAccountArchive(context(), "file:///cache/file.zip", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).resolves.toBeUndefined();
  expect(mocks.uploadArchive).toHaveBeenCalledOnce();
});
it("sanitizes native exceptions that may contain token URLs", async () => {
  mocks.downloadArchive.mockRejectedValue(
    new Error("Failed https://one.example.test/?token=secret"),
  );
  await expect(
    downloadAccountArchive(context(), "token", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).rejects.toThrow(/^Could not continue$/);
  expect(mocks.releaseTransfer).toHaveBeenCalledOnce();
});
it.each([
  ["NETWORK", "Could not reach the server"],
  ["TOO_LARGE", "Account archives must be ZIP files up to 4 GiB."],
  ["INVALID_ARCHIVE", "Invalid account archive"],
])("maps native %s errors into translatable copy", async (code, message) => {
  mocks.uploadArchive.mockRejectedValue({
    code: `ERR_ACCOUNT_ARCHIVE_${code}`,
    message: "private native detail",
  });
  await expect(
    uploadAccountArchive(context(), "file:///cache/file.zip", {
      signal: new AbortController().signal,
      isCurrent: () => true,
    }),
  ).rejects.toThrow(message);
});
