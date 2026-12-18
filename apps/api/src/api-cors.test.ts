import {
  INTEGRATION_CLAIM_CONFIRM_PATH,
  INTEGRATION_CLAIMS_PATH,
  PLUGIN_SUBMISSIONS_PATH,
} from "@rakazo/contracts";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { apiCors } from "./api-cors.js";

const app = new Hono();
app.use(
  "*",
  apiCors("https://app.example.test", (origin) => origin === "https://app.example.test"),
);
app.all("*", (c) => c.json({ ok: true }));
describe("anonymous marketplace CORS", () => {
  it.each([PLUGIN_SUBMISSIONS_PATH, INTEGRATION_CLAIMS_PATH, INTEGRATION_CLAIM_CONFIRM_PATH])(
    "allows credential-free marketing requests only on %s",
    async (path) => {
      const response = await app.request(path, {
        method: "OPTIONS",
        headers: {
          origin: "https://marketing.example.test",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      });
      expect(response.status).toBe(204);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("access-control-allow-credentials")).toBeNull();
      expect(response.headers.get("access-control-allow-headers")).toBe("content-type");
    },
  );
  it.each([
    "/rpc/marketplace/submissions",
    "/api/auth/sign-in/email",
    `${PLUGIN_SUBMISSIONS_PATH}/private`,
    "/api/v1/plugin-submissions-other",
  ])("preserves the private origin boundary for %s", async (path) => {
    const response = await app.request(path, {
      headers: { origin: "https://marketing.example.test" },
    });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
  it("preserves trusted credentialed calls and never caches confirmation links", async () => {
    const privateResponse = await app.request("/rpc/me", {
      headers: { origin: "https://app.example.test" },
    });
    expect(privateResponse.headers.get("access-control-allow-origin")).toBe(
      "https://app.example.test",
    );
    expect(privateResponse.headers.get("access-control-allow-credentials")).toBe("true");
    const confirmation = await app.request(`${INTEGRATION_CLAIM_CONFIRM_PATH}?token=fixture`);
    expect(confirmation.headers.get("cache-control")).toBe("no-store");
    expect(confirmation.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("allows owner assertions only with a trusted credentialed device origin", async () => {
    for (const origin of ["https://app.example.test", "https://evil.example.test"]) {
      const response = await app.request("/api/devices", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "DELETE",
          "access-control-request-headers": "x-taskilo-device-account,x-taskilo-device-session",
        },
      });
      expect(response.headers.get("access-control-allow-origin")).toBe(
        origin === "https://app.example.test" ? origin : null,
      );
      if (origin === "https://app.example.test") {
        expect(response.headers.get("access-control-allow-headers")).toBe(
          "x-taskilo-device-account,x-taskilo-device-session",
        );
        expect(response.headers.get("access-control-allow-credentials")).toBe("true");
      }
    }
  });
});
