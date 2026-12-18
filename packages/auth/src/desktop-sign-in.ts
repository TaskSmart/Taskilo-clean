import { createHash, randomBytes } from "node:crypto";
import {
  DESKTOP_SIGN_IN_CALLBACK_PATH,
  DESKTOP_SIGN_IN_EXCHANGE_PATH,
  DESKTOP_SIGN_IN_PORT_MIN,
  SSO_CALLBACK_PATH,
} from "@rakazo/contracts";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, createAuthMiddleware, getOAuthState } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";

const proof = z.string().regex(/^[a-f0-9]{64}$/);
const codeToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const stateToken = z.uuid();
const grant = z.object({
  destination: z.url(),
  session: z.object({ id: z.string(), userId: z.string() }).optional(),
});

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function grantKey(code: string, state: string, challenge: string): string {
  return `desktop-sign-in:${sha256(`${code}:${state}:${challenge}`)}`;
}

export function desktopSignIn(webOrigin: string): BetterAuthPlugin {
  const origin = new URL(webOrigin).origin;
  return {
    id: "desktop-sign-in",
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === "/callback/:id",
          handler: createAuthMiddleware(async (ctx) => {
            const headers = ctx.context.responseHeaders;
            const location = headers?.get("location");
            const oauth = await getOAuthState();
            if (!location || !headers || !oauth) return;
            const page = URL.parse(location);
            if (!page || page.origin !== origin || page.pathname !== SSO_CALLBACK_PATH) return;
            const port = Number(page.searchParams.get("desktopPort"));
            const challenge = proof.safeParse(page.searchParams.get("desktopChallenge"));
            const state = stateToken.safeParse(page.searchParams.get("nonce"));
            const destination = URL.parse(page.searchParams.get("returnTo") ?? "");
            if (
              !Number.isInteger(port) ||
              port < DESKTOP_SIGN_IN_PORT_MIN ||
              port > 65_535 ||
              !challenge.success ||
              !state.success ||
              !destination ||
              destination.origin !== origin ||
              destination.pathname === SSO_CALLBACK_PATH ||
              destination.username ||
              destination.password
            )
              return;

            const error = page.searchParams.get("error");
            if (error) destination.searchParams.set("error", error);
            const source = ctx.context.newSession?.session;
            // Link callbacks update the existing account and do not issue a new session.
            if (!source && !oauth.link && !error) return;
            const code = randomBytes(32).toString("base64url");
            const record = {
              destination: destination.href,
              session:
                !error && !oauth.link && source
                  ? { id: source.id, userId: source.userId }
                  : undefined,
            } satisfies z.infer<typeof grant>;
            await ctx.context.internalAdapter.createVerificationValue({
              identifier: grantKey(code, state.data, challenge.data),
              value: JSON.stringify(record),
              expiresAt: new Date(Date.now() + 60_000),
            });
            const callback = new URL(`http://127.0.0.1:${port}${DESKTOP_SIGN_IN_CALLBACK_PATH}`);
            callback.searchParams.set("state", state.data);
            callback.searchParams.set("code", code);
            headers.set("location", callback.href);
            headers.set("cache-control", "no-store");
            headers.set("referrer-policy", "no-referrer");
          }),
        },
      ],
    },
    endpoints: {
      exchangeDesktopSignIn: createAuthEndpoint(
        DESKTOP_SIGN_IN_EXCHANGE_PATH,
        { method: "POST", body: z.object({ code: codeToken, state: stateToken, verifier: proof }) },
        async (ctx) => {
          const { code, state, verifier } = ctx.body;
          const adapter = ctx.context.internalAdapter;
          const stored = await adapter.consumeVerificationValue(
            grantKey(code, state, sha256(verifier)),
          );
          if (!stored || stored.expiresAt.getTime() <= Date.now())
            throw new APIError("BAD_REQUEST");
          const parsed = grant.parse(JSON.parse(stored.value));
          if (parsed.session) {
            const { id, userId } = parsed.session;
            const sessions = await adapter.listSessions(userId);
            if (
              !sessions.some(
                (session) => session.id === id && session.expiresAt.getTime() > Date.now(),
              )
            )
              throw new APIError("UNAUTHORIZED");
            const user = await adapter.findUserById(userId);
            if (!user) throw new APIError("UNAUTHORIZED");
            const session = await adapter.createSession(userId);
            if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
            await setSessionCookie(ctx, { session, user });
          }
          ctx.setHeader("Cache-Control", "no-store");
          return ctx.json({ destination: parsed.destination });
        },
      ),
    },
  };
}
