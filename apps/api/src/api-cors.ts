import {
  INTEGRATION_CLAIM_CONFIRM_PATH,
  INTEGRATION_CLAIMS_PATH,
  PLUGIN_SUBMISSIONS_PATH,
} from "@rakazo/contracts";
import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

/** Anonymous forms and public listing data never use cookie or bearer authority. */
export function apiCors(
  webOrigin: string,
  trustedOrigin: (origin: string) => boolean,
): MiddlewareHandler {
  const anonymous = new Set([
    PLUGIN_SUBMISSIONS_PATH,
    INTEGRATION_CLAIMS_PATH,
    INTEGRATION_CLAIM_CONFIRM_PATH,
  ]);
  const publicCors = cors({
    origin: "*",
    credentials: false,
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["content-type"],
  });
  const privateCors = cors({
    origin: (origin) => (!origin ? webOrigin : trustedOrigin(origin) ? origin : ""),
    credentials: true,
  });
  return async (c, next) => {
    if (!anonymous.has(c.req.path)) return privateCors(c, next);
    if (c.req.path !== INTEGRATION_CLAIMS_PATH) c.header("cache-control", "no-store");
    if (c.req.path === INTEGRATION_CLAIM_CONFIRM_PATH) c.header("referrer-policy", "no-referrer");
    return publicCors(c, next);
  };
}
