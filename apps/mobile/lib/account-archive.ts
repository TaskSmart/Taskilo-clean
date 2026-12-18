import { File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ApiRequestContext } from "./api/api";
import { authErrorText } from "./api/user-error";
import { t } from "./i18n/i18n";

export const ACCOUNT_ARCHIVE_MAX_BYTES = 4 * 1024 * 1024 * 1024;
type TransferResponse = { status: number; body?: string; uri?: string };
type ArchiveModule = {
  reserveTransfer(): string;
  uploadArchive(
    id: string,
    url: string,
    uri: string,
    headers: Record<string, string>,
  ): Promise<TransferResponse>;
  downloadArchive(
    id: string,
    url: string,
    headers: Record<string, string>,
  ): Promise<TransferResponse>;
  cancelTransfer(id: string): void;
  releaseTransfer(id: string): void;
};
type TransferOwner = { signal: AbortSignal; isCurrent: () => boolean };
export type AccountArchiveLease = { uri: string; release: () => void };

function nativeArchive(): ArchiveModule | null {
  return requireOptionalNativeModule<ArchiveModule>("TaskiloAccountArchive");
}
export function accountArchiveAvailable(): boolean {
  return nativeArchive() !== null;
}

/** The system picker copied this file into cache; the original provider document is untouched. */
export function releasePickedAccountArchive(uri: string): void {
  try {
    const target = new URL(uri);
    const cache = new URL(Paths.cache.uri);
    const prefix = cache.pathname.endsWith("/") ? cache.pathname : `${cache.pathname}/`;
    if (
      target.protocol !== "file:" ||
      target.host ||
      target.search ||
      target.hash ||
      !target.pathname.startsWith(prefix)
    )
      return;
    const file = new File(target.href);
    if (file.exists) file.delete();
  } catch {
    /* A cache cleanup failure must not change a committed import's result. */
  }
}

function nativeFailure(error: unknown): Error {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === "ERR_ACCOUNT_ARCHIVE_NETWORK") return new Error(t("Could not reach the server"));
  if (code === "ERR_ACCOUNT_ARCHIVE_TOO_LARGE")
    return new Error(t("Account archives must be ZIP files up to 4 GiB."));
  if (code === "ERR_ACCOUNT_ARCHIVE_INVALID_ARCHIVE")
    return new Error(t("Invalid account archive"));
  return new Error(t("Could not continue"));
}

function requireCurrent(owner: TransferOwner): void {
  if (owner.signal.aborted || !owner.isCurrent())
    throw Object.assign(new Error(t("Could not continue")), { name: "AbortError" });
}

function checkResponse(response: TransferResponse): void {
  if (
    !response ||
    !Number.isInteger(response.status) ||
    response.status < 100 ||
    response.status > 599 ||
    (response.body !== undefined &&
      (typeof response.body !== "string" || response.body.length > 64 * 1024))
  )
    throw new Error(t("Could not continue"));
  if (response.status >= 200 && response.status < 300) return;
  let body: unknown;
  try {
    body = JSON.parse(response.body ?? "");
  } catch {
    /* Gateways need not return JSON. */
  }
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string")
    body = { ...body, message: body.error };
  throw new Error(authErrorText(body, t("Could not continue")));
}

async function transfer(
  owner: TransferOwner,
  action: (module: ArchiveModule, id: string) => Promise<TransferResponse>,
): Promise<{ response: TransferResponse; release: () => void }> {
  requireCurrent(owner);
  const module = nativeArchive();
  if (!module) throw new Error(t("Update the app to export or import account data."));
  let id: string;
  try {
    id = module.reserveTransfer();
  } catch (error) {
    throw nativeFailure(error);
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    // Cleanup cannot change whether the server committed an import. Startup also sweeps leftovers.
    try {
      module.releaseTransfer(id);
    } catch {
      /* The native reservation has already been removed. */
    }
  };
  const abort = () => {
    try {
      module.cancelTransfer(id);
    } catch {
      /* Finally still releases it. */
    }
  };
  owner.signal.addEventListener("abort", abort, { once: true });
  try {
    // Reservation precedes this check and async enqueue, including a synchronous abort race.
    if (owner.signal.aborted) abort();
    requireCurrent(owner);
    const response = await action(module, id).catch((error: unknown) => {
      throw nativeFailure(error);
    });
    requireCurrent(owner);
    checkResponse(response);
    return { response, release };
  } catch (error) {
    release();
    throw error;
  } finally {
    // A completed download belongs to the share sheet until its lease is released.
    owner.signal.removeEventListener("abort", abort);
  }
}

export async function downloadAccountArchive(
  context: ApiRequestContext,
  token: string,
  owner: TransferOwner,
): Promise<AccountArchiveLease> {
  const url = `${context.apiBase}/api/account/export?token=${encodeURIComponent(token)}`;
  const result = await transfer(owner, (module, id) =>
    module.downloadArchive(id, url, { ...context.headers }),
  );
  if (typeof result.response.uri !== "string" || !result.response.uri.startsWith("file:///")) {
    result.release();
    throw new Error(t("Could not continue"));
  }
  return { uri: result.response.uri, release: result.release };
}

export async function uploadAccountArchive(
  context: ApiRequestContext,
  uri: string,
  owner: TransferOwner,
): Promise<void> {
  const result = await transfer(owner, (module, id) =>
    module.uploadArchive(id, `${context.apiBase}/api/account/import`, uri, { ...context.headers }),
  );
  result.release();
}
