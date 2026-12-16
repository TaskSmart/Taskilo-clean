import { ORPCError } from "@orpc/server";
import { databaseOutage } from "@rakazo/db";
import { enrichLogContext, getLogContext, getLogger } from "@rakazo/logging";
import { markExpectedFailure } from "@rakazo/logging/hono";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
export const DATABASE_RETRY_AFTER_SECONDS = 5;
const DATABASE_UNAVAILABLE = "db.unavailable";
export function failedOnDatabaseOutage(error: unknown): boolean {
  if (!databaseOutage.failed(error, "api request")) return false;
  markExpectedFailure();
  enrichLogContext({ [DATABASE_UNAVAILABLE]: true });
  return true;
}
export function requestHitDatabaseOutage(): boolean {
  return getLogContext()[DATABASE_UNAVAILABLE] === true;
}
export function databaseUnavailableResponse(): Response {
  return new Response("Service Unavailable", {
    status: 503,
    headers: { "Retry-After": String(DATABASE_RETRY_AFTER_SECONDS), "Cache-Control": "no-store" },
  });
}
export function handleHttpError(error: Error, c: Context): Response {
  if (error instanceof HTTPException) return error.getResponse();
  if (failedOnDatabaseOutage(error)) return databaseUnavailableResponse();
  return c.text("Internal Server Error", 500);
}
export function handleDatabaseRpcError(error: unknown): void {
  if (failedOnDatabaseOutage(error)) throw new ORPCError("SERVICE_UNAVAILABLE", { cause: error });
}
/** Better Auth handles some database errors internally; retain their request-local cause. */
export function authLibraryLogger() {
  return {
    level: "error" as const,
    log: (_level: string, message: string, ...args: unknown[]) => {
      const error = args.find((arg): arg is Error => arg instanceof Error);
      if (error && failedOnDatabaseOutage(error)) return;
      getLogger().error("auth.library.failed", error, { "auth.message": message });
    },
  };
}
export async function withAuthDatabaseOutage(handle: () => Promise<Response>): Promise<Response> {
  const response = await handle();
  if (response.status === 500 && requestHitDatabaseOutage()) return databaseUnavailableResponse();
  if (response.status < 400 && !requestHitDatabaseOutage()) databaseOutage.succeeded();
  return response;
}

/** Only a successful database-backed request ends an outage; health and static routes do not. */
export function finishDatabaseRequest(reply: Response, databaseReadSucceeded: boolean): Response {
  if (requestHitDatabaseOutage())
    reply.headers.set("Retry-After", String(DATABASE_RETRY_AFTER_SECONDS));
  else if (databaseReadSucceeded && reply.status < 500) databaseOutage.succeeded();
  return reply;
}
