import type { Auth } from "@rakazo/auth";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { IsolationError, requireMembership, runAsSystem } from "@rakazo/db";
import { enrichLogContext } from "@rakazo/logging";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Hono, MiddlewareHandler } from "hono";

/**
 * No membership is no actor, which the RPC layer answers as 401. A database
 * failure, including the deployment-settings lookup, must stay a server error
 * so a blip does not look like a rejected session.
 */
export async function actorFromMembership(membership: Promise<Actor>): Promise<Actor | null> {
  try {
    return await membership;
  } catch (error) {
    if (error instanceof IsolationError) return null;
    throw error;
  }
}

/** Who sent a request: its session, and the member it acts as in the Space it names. */
export function requestSessions({
  auth,
  prisma,
  operatorEmail,
}: {
  auth: Auth;
  prisma: PrismaClient;
  operatorEmail?: string;
}) {
  const sampled = new Map<string, number>();
  // Sample authenticated traffic without changing session refresh timestamps.
  function recordRequest(id: string, userId: string) {
    const now = Date.now();
    if ((sampled.get(id) ?? 0) > now) return;
    if (sampled.size >= 10000) sampled.clear();
    sampled.set(id, now + 60000);
    void bestEffort(
      "record recent authenticated request",
      runAsSystem("update the authenticated session's request timestamp", async () => {
        await prisma.$executeRaw`UPDATE "session" SET "lastRequestAt" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      WHERE id=${id} AND "userId"=${userId} AND ("lastRequestAt" IS NULL OR "lastRequestAt"<${new Date(now - 60000)})`;
      }),
    );
  }
  // Reading a session here can renew it. The browser must get the renewed cookie too,
  // or it keeps the one from sign-in and is signed out when that one expires.
  const renewedSessionCookies = new WeakMap<Request, string[]>();
  const readSession = async (request: Request, disableRefresh = false) => {
    const { headers, response } = await auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
      query: { disableRefresh },
    });
    // A native client signs in with a bearer token and keeps no cookie.
    const incomingCookieNames = new Set(
      (request.headers.get("cookie") ?? "").split(";").map((cookie) => cookie.trim().split("=")[0]),
    );
    const cookies = headers
      .getSetCookie()
      .filter((cookie) => incomingCookieNames.has(cookie.split("=")[0]));
    if (cookies.length > 0) renewedSessionCookies.set(request, cookies);
    return response;
  };
  const sendRenewedCookies: MiddlewareHandler = async (c, next) => {
    const request = c.req.raw;
    await next();
    for (const cookie of renewedSessionCookies.get(request) ??
      renewedSessionCookies.get(c.req.raw) ??
      []) {
      c.header("set-cookie", cookie, { append: true });
    }
  };
  const requestSession = async (
    request: Request,
    disableRefresh = false,
    spaceId = request.headers.get("x-rakazo-space-id"),
  ) => {
    // The bearer plugin turns a signed `Authorization: Bearer` into the session cookie.
    const session = await readSession(request, disableRefresh);
    if (!session?.user) return null;
    const actor = await actorFromMembership(
      requireMembership(prisma, session.user, spaceId, session.session, operatorEmail),
    );
    if (operatorEmail && actor && !disableRefresh) recordRequest(session.session.id, actor.userId);
    if (actor) return { actor, sessionId: session.session.id };
    if (!spaceId || disableRefresh) return null;
    // A deletion claim ends ordinary access. Only the RPC recovery paths
    // may use this separate membership, never HTTP handlers or streams.
    const member = await prisma.spaceMember.findFirst({
      where: { spaceId, userId: session.user.id, space: { deletingAt: { not: null } } },
      select: { spaceId: true, userId: true },
    });
    return (
      member && {
        actor: null,
        deletingMember: { ...member, email: session.user.email, isDeploymentOwner: false },
        sessionId: session.session.id,
      }
    );
  };
  /**
   * The signed-in member, added to the request's log context; null answers 401. A request the
   * browser makes itself carries no Space header, so its route may name the Space instead.
   */
  const sessionActor = async (request: Request, spaceId?: string | null) => {
    const actor = (await requestSession(request, false, spaceId ?? undefined))?.actor ?? null;
    if (actor) enrichLogContext({ "user.id": actor.userId, "space.id": actor.spaceId });
    return actor;
  };
  return { readSession, sendRenewedCookies, requestSession, sessionActor };
}

export function mountPrivateResponseHeaders(app: Hono) {
  // Session and account replies must never be stored by a client or an HTTP cache.
  for (const path of ["/api/auth/*", "/rpc/*"]) {
    app.use(path, async (c, next) => {
      await next();
      c.header("cache-control", "no-store");
    });
  }
}
