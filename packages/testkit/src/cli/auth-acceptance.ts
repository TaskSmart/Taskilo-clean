import { generateKeyPairSync } from "node:crypto";
import { serve } from "@hono/node-server";
import type { TransactionalEmail } from "@rakazo/adapter-kit";
import { withClientIp } from "@rakazo/api/client-ip";
import { createAuth, publicSignInProviders, socialAuthFromFields } from "@rakazo/auth";
import {
  createDb,
  installAuditEventStore,
  installSecurityEventStore,
  runAsSystem,
} from "@rakazo/db";

// This server is deliberately separate from the application: it sends no real mail,
// starts no agent services, and accepts only an explicitly named local test database.
const databaseUrl = new URL(process.env.TASKILO_AUTH_TEST_DATABASE_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(databaseUrl.hostname) ||
  !databaseUrl.pathname.startsWith("/taskilo_auth_")
) {
  throw new Error(
    "TASKILO_AUTH_TEST_DATABASE_URL must name a disposable local taskilo_auth_* database",
  );
}
const origin = new URL(process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:5185");
if (origin.protocol !== "http:" || origin.hostname !== "localhost")
  throw new Error("Authentication acceptance uses an HTTP localhost web origin");
const port = Number(process.env.AUTH_TEST_API_PORT ?? 3115);
const { prisma, pool } = createDb(databaseUrl.href);
installAuditEventStore(prisma);
installSecurityEventStore(prisma);
const messages: Pick<TransactionalEmail, "to" | "text">[] = [];
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const social = socialAuthFromFields({
  googleClientId: "auth-acceptance.apps.googleusercontent.com",
  googleClientSecret: "disposable-test-value",
  appleClientId: "test.example.auth-acceptance",
  appleTeamId: "EXAMPLE123",
  appleKeyId: "EXAMPLE456",
  applePrivateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
});
const auth = createAuth(prisma, {
  secret: "disposable-taskilo-auth-acceptance-secret",
  baseURL: origin.origin,
  webOrigin: origin.origin,
  signupsEnabled: "true",
  signupAllowlist: "",
  social,
  email: {
    describe: () => ({
      id: "auth-acceptance",
      contractVersion: "1",
      adapterVersion: "1",
      capabilities: { transactional: true },
    }),
    send: async (message) => {
      messages.push({ to: message.to, text: message.text });
    },
  },
});
const headers = { "content-type": "application/json", "cache-control": "no-store" };
const server = serve({
  hostname: "127.0.0.1",
  port,
  fetch: (request) =>
    runAsSystem("handle disposable authentication acceptance request", async () => {
      const path = new URL(request.url).pathname;
      if (path === "/api/auth/capabilities")
        return new Response(
          JSON.stringify({
            sso: null,
            providers: publicSignInProviders(social, undefined),
            passwordAuth: true,
            passwordReset: true,
            resetUrl: `${origin.origin}/reset-password`,
            emailCode: true,
            passkeyRpId: auth.passkeyRpId,
          }),
          { headers },
        );
      if (path === "/api/test/emails") return new Response(JSON.stringify(messages), { headers });
      return auth.handler(withClientIp(request, "127.0.0.1"));
    }),
});
function stop() {
  server.close();
  void prisma
    .$disconnect()
    .then(() => pool.end())
    .finally(() => process.exit(0));
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
console.log(`Disposable authentication server ready on 127.0.0.1:${port}`);
