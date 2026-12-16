import type { UserDeviceHub } from "@rakazo/adapters";
import {
  USER_DEVICE_FORWARD_PATH,
  USER_DEVICE_MAX_MESSAGE_BYTES,
  userDeviceForwardBody,
  validUserDeviceForwardSecret,
} from "@rakazo/adapters";
import { Hono } from "hono";
import { readBoundedBody } from "./http/http-body.js";

/** Separate from account APIs: internal forwarding accepts only its purpose-specific bearer. */
export function userDeviceGatewayRoutes(deps: { hub: UserDeviceHub; forwardSecret: string }) {
  const routes = new Hono();
  routes.post(USER_DEVICE_FORWARD_PATH, async (c) => {
    c.header("cache-control", "no-store");
    if (
      c.req.header("origin") !== undefined ||
      c.req.header("cookie") !== undefined ||
      !validUserDeviceForwardSecret(deps.forwardSecret, c.req.header("authorization"))
    )
      return c.json({ error: "unauthorized" }, 401);
    if (!/^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? ""))
      return c.json({ error: "json_required" }, 400);
    const raw = await readBoundedBody(c.req.raw, USER_DEVICE_MAX_MESSAGE_BYTES);
    if (raw === null) return c.json({ error: "request_too_large" }, 413);
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return c.json({ error: "invalid_request" }, 400);
    }
    const body = userDeviceForwardBody.safeParse(input);
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const { request, ...route } = body.data;
    return deps.hub.stream(route, request, c.req.raw.signal);
  });
  return routes;
}
