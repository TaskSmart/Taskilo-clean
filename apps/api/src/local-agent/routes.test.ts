import type { PrismaClient } from "@rakazo/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { LOCAL_AGENT_API_PATH, mountLocalAgentRoutes } from "./routes.js";

function fixture(publicOrigin = "http://127.0.0.1:3001") {
  const app = new Hono();
  const prisma = {
    localAgentDevice: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (fn) => fn(prisma)),
  };
  mountLocalAgentRoutes(app, {
    prisma: prisma as unknown as PrismaClient,
    publicOrigin,
    events: { notify: vi.fn() },
    actor: async () => null,
  });
  return app;
}

function authenticatedFixture() {
  const app = new Hono();
  const prisma = {
    localAgentDevice: { findUnique: vi.fn().mockResolvedValue(null) },
    $transaction: vi.fn(async (fn) => fn(prisma)),
  };
  mountLocalAgentRoutes(app, {
    prisma: prisma as unknown as PrismaClient,
    publicOrigin: "http://127.0.0.1:3001",
    events: { notify: vi.fn() },
    actor: async () => ({
      email: "account@example.test",
      isDeploymentOwner: false,
      userId: "account-1",
      spaceId: "space-1",
    }),
  });
  return app;
}

describe("local-agent transport boundary", () => {
  it("returns only the authenticated identity needed to bind a device proof", async () => {
    const response = await authenticatedFixture().request(
      `${LOCAL_AGENT_API_PATH}/pairing-context`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accountId: "account-1", workspaceId: "space-1" });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("requires account authentication for registration", async () => {
    const response = await fixture().request(`${LOCAL_AGENT_API_PATH}/devices`, { method: "POST" });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("rejects remote plaintext transport", async () => {
    const response = await fixture("http://server.example.test").request(
      `${LOCAL_AGENT_API_PATH}/devices`,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: "tls_required" } });
  });
  it("rejects untrusted browser origins", async () => {
    const response = await fixture().request(`${LOCAL_AGENT_API_PATH}/devices`, {
      headers: { origin: "https://attacker.example.test" },
    });
    expect(response.status).toBe(403);
  });
  it("requires device credentials for transport endpoints", async () => {
    const response = await fixture().request(`${LOCAL_AGENT_API_PATH}/bridge/commands`);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: "unauthorized" } });
  });
  it("rejects unknown protocol versions before touching persistence", async () => {
    const response = await fixture().request(`${LOCAL_AGENT_API_PATH}/bridge/events`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${"x".repeat(43)}` },
      body: JSON.stringify({ protocolVersion: 99 }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid_frame" } });
  });
  it("requires JSON and caps streamed frames", async () => {
    const headers = { "content-type": "text/plain", authorization: `Bearer ${"x".repeat(43)}` };
    const response = await fixture().request(`${LOCAL_AGENT_API_PATH}/bridge/events`, {
      method: "POST",
      headers,
      body: "{}",
    });
    expect(response.status).toBe(400);
    const oversized = await fixture().request(`${LOCAL_AGENT_API_PATH}/bridge/events`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "x".repeat(262_145),
    });
    expect(oversized.status).toBe(413);
  });
});
