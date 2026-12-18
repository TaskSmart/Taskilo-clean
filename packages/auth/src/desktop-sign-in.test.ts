import { createHash, randomUUID } from "node:crypto";
import { expo } from "@better-auth/expo";
import { DESKTOP_SIGN_IN_EXCHANGE_PATH, SSO_CALLBACK_PATH } from "@rakazo/contracts";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { desktopSignIn } from "./desktop-sign-in.js";

const origin = "https://taskilo.example.test";
const api = `${origin}/api/auth`;

afterEach(() => vi.unstubAllGlobals());

it("exchanges a browser sign-in once, only when the desktop proves it started the attempt", async () => {
  vi.stubGlobal("fetch", async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.origin).toBe("https://oauth2.googleapis.com");
    return Response.json({ access_token: "offline-access", token_type: "Bearer", expires_in: 300 });
  });
  const auth = betterAuth({
    secret: "offline-sign-in-test-secret-over-32-characters",
    baseURL: origin,
    database: memoryAdapter({ user: [], account: [], verification: [], session: [] }),
    socialProviders: {
      google: {
        clientId: "offline-client",
        clientSecret: "offline-secret",
        getUserInfo: async () => ({
          user: {
            name: "Offline User",
            email: "user@example.test",
            emailVerified: true,
          },
          data: {
            sub: "offline-user",
            name: "Offline User",
            given_name: "Offline",
            family_name: "User",
            email: "user@example.test",
            email_verified: true,
            aud: "offline-client",
            azp: "offline-client",
            iss: "https://accounts.google.com",
            iat: 0,
            exp: 300,
            picture: "https://example.test/avatar.png",
          },
        }),
      },
    },
    plugins: [expo(), desktopSignIn(origin)],
  });
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${api}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin },
        body: JSON.stringify(body),
      }),
    );
  const state = randomUUID();
  const verifier = "1".repeat(64);
  const destination = `${origin}/app`;
  const callback = new URL(SSO_CALLBACK_PATH, origin);
  callback.search = new URLSearchParams({
    nonce: state,
    desktopPort: "50001",
    desktopChallenge: createHash("sha256").update(verifier).digest("hex"),
    returnTo: destination,
  }).toString();
  const start = await post("/sign-in/social", {
    provider: "google",
    callbackURL: callback.href,
    disableRedirect: true,
  });
  expect(start.status).toBe(200);
  const authorize = new URL(z.object({ url: z.url() }).parse(await start.json()).url);
  const proxy = new URL(`${api}/expo-authorization-proxy`);
  proxy.searchParams.set("authorizationURL", authorize.href);
  const browser = await auth.handler(new Request(proxy));
  expect(browser.headers.get("location")).toBe(authorize.href);
  const returned = await auth.handler(
    new Request(
      `${api}/callback/google?${new URLSearchParams({
        code: "offline-provider-code",
        state: authorize.searchParams.get("state") ?? "",
      })}`,
      {
        headers: {
          cookie: browser.headers
            .getSetCookie()
            .map((cookie) => cookie.split(";")[0])
            .join("; "),
        },
      },
    ),
  );
  const local = new URL(returned.headers.get("location") ?? "");
  expect(local.origin + local.pathname).toBe("http://127.0.0.1:50001/taskilo-sign-in");
  expect(local.searchParams.get("state")).toBe(state);
  const code = local.searchParams.get("code");
  const exchange = (proof: string) =>
    post(DESKTOP_SIGN_IN_EXCHANGE_PATH, { code, state, verifier: proof });
  expect((await exchange("2".repeat(64))).status).toBe(400);
  const accepted = await exchange(verifier);
  expect(await accepted.json()).toEqual({ destination });
  const cookie = accepted.headers.getSetCookie().find((value) => value.includes("session_token="));
  expect(cookie).toContain("HttpOnly");
  const session = await auth.handler(
    new Request(`${api}/get-session`, { headers: { cookie: cookie?.split(";")[0] ?? "" } }),
  );
  expect(await session.json()).toMatchObject({ user: { email: "user@example.test" } });
  expect((await exchange(verifier)).status).toBe(400);
});
