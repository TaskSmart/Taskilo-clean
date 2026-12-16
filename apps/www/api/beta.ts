import { TASKILO_STAGING_ORIGIN } from "@rakazo/contracts";

// The marketing site never needs database, SMTP, or provider credentials.
// Forward only the bounded public request, never cookies or authorization.
const MAX_BYTES = 4_096;
export async function forwardBetaRequest(
  request: Request,
  env: Record<string, string | undefined>,
  send: typeof fetch = fetch,
) {
  const reply = (status: number, body: unknown) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return reply(405, { error: "Method not allowed" });
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin) return reply(403, { error: "Invalid origin" });
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return reply(415, { error: "JSON required" });
  const originSetting = env.TASKILO_BETA_API_ORIGIN;
  if (!originSetting)
    return reply(503, {
      error: "Mobile beta registration is being prepared. Use Taskilo online for now.",
    });
  let target: URL;
  try {
    target = new URL(originSetting);
    if (
      target.protocol !== "https:" ||
      target.username ||
      target.password ||
      target.pathname !== "/" ||
      target.search ||
      target.hash
    )
      throw new Error();
  } catch {
    return reply(503, { error: "Beta registration is unavailable" });
  }
  if ((origin === TASKILO_STAGING_ORIGIN) !== (target.origin === TASKILO_STAGING_ORIGIN))
    return reply(503, { error: "Beta registration is unavailable" });
  const reader = request.body?.getReader();
  if (!reader) return reply(400, { error: "Invalid request" });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        return reply(413, { error: "Request too large" });
      }
      chunks.push(value);
    }
  } catch {
    return reply(400, { error: "Invalid request" });
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const response = await send(new URL("/api/beta/request", target), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json", Origin: origin },
      body,
    });
    // Never expose an upstream stack trace or infrastructure error body.
    return response.ok
      ? reply(200, { ok: true })
      : reply(response.status === 400 ? 400 : 503, {
          error: "We could not send the confirmation. Please try again later.",
        });
  } catch {
    return reply(503, { error: "Beta registration is temporarily unavailable" });
  }
}
export default { fetch: (request: Request) => forwardBetaRequest(request, process.env) };
