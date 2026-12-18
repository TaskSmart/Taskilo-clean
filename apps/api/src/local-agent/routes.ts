import type { Actor } from "@rakazo/contracts";
import {
  LOCAL_AGENT_MAX_FRAME_BYTES,
  LocalAgentClientEnvelopeSchema,
  LocalAgentHostEnvelopeSchema,
} from "@rakazo/contracts";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import type { Context } from "hono";
import { Hono } from "hono";
import { readBoundedBody } from "../http/http-body.js";
import { LocalAgentError } from "./policy.js";
import { createLocalAgentService, strictObject, stringField } from "./service.js";

export const LOCAL_AGENT_API_PATH = "/api/v1/local-agent";

/** Outbound authenticated HTTP transport; frames are identical to the WebSocket protocol.
 * Polling never reissues a claimed start. Bridge event retries use the durable acceptedSequence.
 */
export function mountLocalAgentRoutes(
  app: Hono,
  deps: {
    prisma: PrismaClient;
    events: Pick<ThreadEvents, "notify">;
    actor: (request: Request) => Promise<Actor | null>;
    trustedOrigin?: (origin: string) => boolean;
    publicOrigin?: string;
    enabled?: () => boolean;
    now?: () => Date;
  },
) {
  const service = createLocalAgentService(deps);
  const routes = new Hono();
  routes.onError((error, c) => {
    if (error instanceof LocalAgentError)
      return c.json({ error: { code: error.code } }, error.status);
    if (error.name === "ZodError") return c.json({ error: { code: "invalid_frame" } }, 400);
    if ("code" in error && error.code === "P2002")
      return c.json({ error: { code: "conflict" } }, 409);
    throw error;
  });
  const prefix = LOCAL_AGENT_API_PATH;
  const actor = async (c: Context) => {
    const current = await deps.actor(c.req.raw);
    if (!current) throw new LocalAgentError("unauthorized", 401);
    return current;
  };
  const token = (c: Context) => {
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(header);
    if (!match?.[1]) throw new LocalAgentError("unauthorized", 401);
    return match[1];
  };
  const body = async (c: Context): Promise<unknown> => {
    if (!/^application\/json(?:;|$)/i.test(c.req.header("content-type") ?? ""))
      throw new LocalAgentError("json_required", 400);
    const raw = await readBoundedBody(c.req.raw, LOCAL_AGENT_MAX_FRAME_BYTES);
    if (raw === null) throw new LocalAgentError("frame_too_large", 413);
    try {
      return JSON.parse(raw);
    } catch {
      throw new LocalAgentError("invalid_json", 400);
    }
  };
  routes.use(`${prefix}/*`, async (c, next) => {
    c.header("cache-control", "no-store");
    try {
      const url = new URL(deps.publicOrigin ?? c.req.url);
      if (
        url.protocol !== "https:" &&
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ) {
        throw new LocalAgentError("tls_required", 403);
      }
      const origin = c.req.header("origin");
      if (origin && origin !== new URL(c.req.url).origin && !deps.trustedOrigin?.(origin))
        throw new LocalAgentError("origin_denied", 403);
      await next();
    } catch (error) {
      if (error instanceof LocalAgentError)
        return c.json({ error: { code: error.code } }, error.status);
      if (error instanceof Error && error.name === "ZodError")
        return c.json({ error: { code: "invalid_frame" } }, 400);
      // Do not leak database constraints, credentials or native identifiers in error responses.
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        return c.json({ error: { code: "conflict" } }, 409);
      }
      throw error;
    }
  });
  routes.post(`${prefix}/devices`, async (c) =>
    c.json(await service.pair(await actor(c), await body(c)), 201),
  );
  routes.get(`${prefix}/pairing-context`, async (c) => {
    const current = await actor(c);
    return c.json({ accountId: current.userId, workspaceId: current.spaceId });
  });
  routes.get(`${prefix}/devices`, async (c) =>
    c.json({ devices: await service.devices(await actor(c)) }),
  );
  routes.post(`${prefix}/devices/:id/rename`, async (c) => {
    const input = strictObject(await body(c), ["name"]);
    return c.json(await service.rename(await actor(c), c.req.param("id"), input.name));
  });
  routes.post(`${prefix}/devices/:id/revoke`, async (c) =>
    c.json(await service.revoke(await actor(c), c.req.param("id"))),
  );
  routes.get(`${prefix}/devices/:id/grants`, async (c) =>
    c.json({ grants: await service.grants(await actor(c), c.req.param("id")) }),
  );
  routes.post(`${prefix}/devices/:deviceId/grants/:id/revoke`, async (c) =>
    c.json(await service.revokeGrant(await actor(c), c.req.param("deviceId"), c.req.param("id"))),
  );
  routes.post(`${prefix}/bridge/rotate`, async (c) => c.json(await service.rotate(token(c))));
  routes.post(`${prefix}/bridge/grants`, async (c) =>
    c.json(await service.grant(token(c), await body(c)), 201),
  );
  routes.get(`${prefix}/bridge/commands`, async (c) => c.json(await service.poll(token(c))));
  routes.get(`${prefix}/bridge/state`, async (c) => c.json(await service.bridgeState(token(c))));
  routes.post(`${prefix}/bridge/events`, async (c) =>
    c.json(await service.receive(token(c), LocalAgentHostEnvelopeSchema.parse(await body(c)))),
  );
  routes.post(`${prefix}/runs`, async (c) => {
    const current = await actor(c);
    const input = LocalAgentClientEnvelopeSchema.parse(await body(c));
    if (input.type !== "run.start") throw new LocalAgentError("invalid_command", 400);
    return c.json(await service.start(current, input), 201);
  });
  routes.get(`${prefix}/runs/:id`, async (c) =>
    c.json(await service.getRun(await actor(c), c.req.param("id"))),
  );
  routes.post(`${prefix}/runs/:id/cancel`, async (c) =>
    c.json(await service.cancel(await actor(c), c.req.param("id"))),
  );
  routes.post(`${prefix}/runs/:id/approvals/:approvalId`, async (c) => {
    const current = await actor(c);
    const input = strictObject(await body(c), ["decision"]);
    if (input.decision !== "allow" && input.decision !== "deny")
      throw new LocalAgentError("invalid_decision", 400);
    return c.json(
      await service.decide(current, c.req.param("id"), c.req.param("approvalId"), input.decision),
    );
  });
  routes.post(`${prefix}/sessions/:threadId/fresh`, async (c) =>
    c.json(await service.freshSession(await actor(c), stringField(c.req.param("threadId")))),
  );
  app.route("/", routes);
  return service;
}
