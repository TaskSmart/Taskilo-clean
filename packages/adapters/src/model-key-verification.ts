import { deadlineSignal, normalizeImportProvider } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";

const MODEL_CONNECT_TIMEOUT_MS = 30_000;
const MODEL_KEY_REJECTED_ERROR = "The provider rejected this API key.";
const KEY_CHECK_URLS = new Map([
  ["openrouter", "https://openrouter.ai/api/v1/key"],
  ["deepseek", "https://api.deepseek.com/models"],
  ["google", "https://generativelanguage.googleapis.com/v1beta/models"],
]);

const KEY_CHECK_CANCELLED = "Could not verify the API key. Try again.";

/** Google reports invalid keys as HTTP 400 with a structured ErrorInfo reason. */
async function googleKeyWasRejected(response: Response): Promise<boolean> {
  const reader = response.body?.getReader();
  if (!reader) return false;
  try {
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) return false;
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const body = JSON.parse(text) as { error?: { details?: Array<{ reason?: string }> } };
    return (
      Array.isArray(body.error?.details) &&
      body.error.details.some((detail) => detail?.reason === "API_KEY_INVALID")
    );
  } catch {
    return false;
  } finally {
    void bestEffort("model key verification cancel", reader.cancel());
    reader.releaseLock();
  }
}

/** Refuses only a key the provider rejects; a slow or failing provider is no reason to block saving it. */
export async function verifyCatalogProviderApiKey(
  input: { provider: string; apiKey: string },
  fetchImpl: typeof fetch = globalThis.fetch,
  signal?: AbortSignal,
): Promise<void> {
  if (/[\r\n\0]/.test(input.apiKey)) throw new Error("Invalid API key.");
  const provider = normalizeImportProvider(input.provider);
  const url = KEY_CHECK_URLS.get(provider);
  if (!url) return;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers:
        provider === "google"
          ? { "x-goog-api-key": input.apiKey.trim() }
          : { Authorization: `Bearer ${input.apiKey.trim()}` },
      redirect: "error",
      signal: deadlineSignal(MODEL_CONNECT_TIMEOUT_MS, signal),
    });
  } catch {
    // Transport errors may contain the request's credential. Never forward them.
    if (signal?.aborted) throw new Error(KEY_CHECK_CANCELLED);
    return;
  }
  const rejected =
    provider === "google" && response.status === 400
      ? await googleKeyWasRejected(response)
      : response.status === 401 || response.status === 403;
  void bestEffort("model key verification cancel", response.body?.cancel());
  if (rejected) {
    throw new Error(MODEL_KEY_REJECTED_ERROR);
  }
  if (signal?.aborted) throw new Error(KEY_CHECK_CANCELLED);
}
