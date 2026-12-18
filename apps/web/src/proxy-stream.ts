import type { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** A failed upstream or a cancelled client must close both sides of a proxied response. */
export function pipeProxyResponse(incoming: Readable, response: Writable): void {
  void pipeline(incoming, response).catch(() => response.destroy());
}
