import type { ModelHeaderRow } from "../models/model-headers.js";
import { ModelHeaderRowsSchema, ModelHeadersSchema } from "../models/model-headers.js";

/** Rakazo names its own request headers; a configured header must not replace them. */
function allowedServerHeaderName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return (
    ![
      "origin",
      "referer",
      "cookie2",
      "set-cookie",
      "via",
      "forwarded",
      "x-forwarded-for",
      "x-forwarded-host",
      "x-forwarded-proto",
    ].includes(lower) &&
    !lower.startsWith("x-forwarded-") &&
    !lower.startsWith("x-rakazo-") &&
    !lower.startsWith("x-taskilo-")
  );
}

/**
 * Headers a client sends with every request to one server, such as an access proxy's
 * service credentials. Validated before storage and again when read back.
 */
export const ServerHeadersSchema = ModelHeadersSchema.refine(
  (headers) => Object.keys(headers).every(allowedServerHeaderName),
  "Invalid custom headers",
);

/** Null for anything unusable, so a damaged saved value never reaches a request. */
export function parseServerHeaders(input: unknown): Record<string, string> | null {
  const parsed = ServerHeadersSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function serverHeadersFromRows(rows: ModelHeaderRow[]): Record<string, string> {
  const filled = rows.filter((row) => row.name.trim() !== "" || row.value !== "");
  const parsed = ModelHeaderRowsSchema.safeParse(filled);
  const headers = parsed.success
    ? parseServerHeaders(Object.fromEntries(parsed.data.map((row) => [row.name, row.value])))
    : null;
  if (headers === null) throw new Error("Invalid custom headers");
  return headers;
}

/** Access credentials never cross public or private-LAN plain HTTP. */
export function serverHeadersForOrigin(
  url: string,
  apiBase: string,
  input: unknown,
): Record<string, string> {
  const headers = parseServerHeaders(input);
  if (!headers) return {};
  try {
    const target = new URL(url),
      base = new URL(apiBase);
    // Electron's WebSocket handshake uses the matching HTTP server origin.
    if (target.protocol === "wss:") target.protocol = "https:";
    else if (target.protocol === "ws:") target.protocol = "http:";
    const loopback =
      base.hostname === "localhost" ||
      base.hostname === "[::1]" ||
      /^127(?:\.\d{1,3}){3}$/.test(base.hostname);
    return target.origin === base.origin &&
      !target.username &&
      !target.password &&
      !base.username &&
      !base.password &&
      (base.protocol === "https:" || (base.protocol === "http:" && loopback))
      ? { ...headers }
      : {};
  } catch {
    return {};
  }
}
