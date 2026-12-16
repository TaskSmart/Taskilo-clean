import { ORPCError, onError, os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { SandboxUnavailableError } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import { DatabaseOutage, databaseOutage } from "@rakazo/db";
import type { TestSink } from "@rakazo/logging";
import {
  createLogger,
  createTestSink,
  getLogger,
  installLogger,
  runWithLogContext,
} from "@rakazo/logging";

import { requestLogging } from "@rakazo/logging/hono";

import { Hono } from "hono";

import { HTTPException } from "hono/http-exception";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  authLibraryLogger,
  finishDatabaseRequest,
  handleDatabaseRpcError,
  handleHttpError,
  withAuthDatabaseOutage,
} from "./database-outage-errors.js";

const down = () =>
  Object.assign(new Error("database address and sensitive details"), { code: "57P01" });

describe("database outage HTTP and RPC responses", () => {
  let previous: ReturnType<typeof getLogger>;
  let sink: ReturnType<typeof createTestSink>;
  beforeEach(() => {
    previous = getLogger();
    sink = createTestSink();
    installLogger(createLogger({ service: "test", sinks: [sink] }));
    databaseOutage.succeeded();
  });
  afterEach(() => {
    databaseOutage.succeeded();
    installLogger(previous);
    vi.restoreAllMocks();
  });
  function app() {
    const app = new Hono();
    app.onError(handleHttpError);
    app.use("*", requestLogging());
    return app;
  }
  it("returns an opaque retryable 503 for a failed session/membership read", async () => {
    const api = app();
    api.get("/session", () => {
      throw down();
    });
    const response = await api.request("/session");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe("Service Unavailable");
    expect(sink.events.some((event) => event.message === "database unavailable; backing off")).toBe(
      true,
    );
    expect(sink.events.some((event) => event.message === "http.request.failed")).toBe(false);
    expect(sink.events.find((event) => event.message === "http.request.completed")?.level).toBe(
      "warn",
    );
  });
  it("preserves HTTP exceptions and ordinary 500 diagnostics", async () => {
    const api = app();
    api.get("/large", () => {
      throw new HTTPException(413, { message: "Too large" });
    });
    api.get("/bug", () => {
      throw new Error("implementation fault");
    });
    expect((await api.request("/large")).status).toBe(413);
    const response = await api.request("/bug");
    expect(response.status).toBe(500);
    expect(response.headers.has("retry-after")).toBe(false);
    expect(await response.text()).toBe("Internal Server Error");
    expect(sink.events.some((event) => event.message === "http.request.failed")).toBe(true);
  });
  it("maps RPC failures without retrying a mutation, and limits Retry-After to database outages", async () => {
    let calls = 0;
    const router = {
      broken: os.handler(async () => {
        calls++;
        throw down();
      }),
      vendor: os.handler(async () => {
        throw new ORPCError("SERVICE_UNAVAILABLE");
      }),
      ok: os.handler(async () => "ok"),
    };
    const handler = new RPCHandler(router, {
      clientInterceptors: [onError((error) => handleDatabaseRpcError(error))],
    });
    const api = app();
    api.use("/rpc/*", async (c) => {
      const { matched, response } = await handler.handle(c.req.raw, { prefix: "/rpc" });
      return matched
        ? finishDatabaseRequest(c.newResponse(response.body, response), true)
        : c.notFound();
    });
    const request = (path: string) =>
      api.request(`/rpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: {} }),
      });
    const response = await request("broken");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(calls).toBe(1);
    expect(await response.text()).not.toContain("sensitive");
    const vendor = await request("vendor");
    expect(vendor.status).toBe(503);
    expect(vendor.headers.has("retry-after")).toBe(false);
    const recovered = vi.spyOn(databaseOutage, "succeeded");
    expect((await request("ok")).status).toBe(200);
    expect(recovered).toHaveBeenCalledTimes(1);
  });
  it("converts an auth-library 500 only if its own request logged a database outage", async () => {
    const api = app();
    api.get("/auth/down", () =>
      withAuthDatabaseOutage(async () => {
        authLibraryLogger().log("error", "failed", down());
        return new Response("Internal", { status: 500 });
      }),
    );
    api.get("/auth/bug", () =>
      withAuthDatabaseOutage(async () => {
        authLibraryLogger().log("error", "failed", new Error("bug"));
        return new Response("Internal", { status: 500 });
      }),
    );
    const response = await api.request("/auth/down");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    const bug = await api.request("/auth/bug");
    expect(bug.status).toBe(500);
    expect(bug.headers.has("retry-after")).toBe(false);
  });
  it("keeps concurrent request outage flags isolated and does not declare recovery on a failed request", async () => {
    const api = app();
    const { resolve: release, promise: held } = deferred<void>();
    const succeeded = vi.spyOn(databaseOutage, "succeeded");
    api.get("/auth/down", () =>
      withAuthDatabaseOutage(async () => {
        authLibraryLogger().log("error", "failed", down());
        await held;
        return new Response("Internal", { status: 500 });
      }),
    );
    api.get("/static", () => finishDatabaseRequest(new Response("ok"), false));
    const pending = api.request("/auth/down");
    await Promise.resolve();
    const healthy = await api.request("/static");
    release();
    const failed = await pending;
    expect(healthy.headers.has("retry-after")).toBe(false);
    expect(failed.status).toBe(503);
    expect(succeeded).not.toHaveBeenCalled();
  });
  it("ends an outage on successful auth traffic", async () => {
    const api = app();
    const succeeded = vi.spyOn(databaseOutage, "succeeded");
    api.get("/auth/ok", () => withAuthDatabaseOutage(async () => new Response("ok")));
    expect((await api.request("/auth/ok")).status).toBe(200);
    expect(succeeded).toHaveBeenCalledOnce();
  });
});

import { withAuthLibraryFailures } from "./auth/auth-library-failures.js";

import { handleRpcError, requestHitDatabaseOutage } from "./rpc-errors.js";

let sink: TestSink;

beforeEach(() => {
  installLogger(createLogger({ service: "rakazo-api", level: "off", sinks: [] }));
  databaseOutage.succeeded();
  sink = createTestSink();
  installLogger(createLogger({ service: "rakazo-api", sinks: [sink] }));
});

afterEach(() => {
  installLogger(createLogger({ service: "rakazo-api", level: "off", sinks: [] }));
  databaseOutage.succeeded();
});

/** Prisma's error while Postgres fails over. */
function unreachable() {
  return Object.assign(new Error("Can't reach database server at db:5432"), { code: "P1001" });
}

function app() {
  const app = new Hono();
  app.onError(handleHttpError);
  app.use("*", requestLogging());
  // The session lookup that runs before every signed-in request, failing as during the drill.
  app.use("/rpc/*", async () => {
    authLibraryLogger().log("error", "INTERNAL_SERVER_ERROR", unreachable());
    throw unreachable();
  });
  app.get("/boom", () => {
    throw new Error("boom");
  });
  return app;
}

const logged = () =>
  sink.events
    .filter((event) => event.level !== "info" && event.message !== "http.request.completed")
    .map((event) => `${event.level}:${event.message}`);

describe("a request during a database outage", () => {
  it("answers 503 with Retry-After and logs the outage once for every request it fails", async () => {
    // Recovery deliberately preserves the anti-flapping window across earlier requests.
    const outage = new DatabaseOutage();
    using _failed = vi
      .spyOn(databaseOutage, "failed")
      .mockImplementation(outage.failed.bind(outage));
    const server = app();
    for (let request = 0; request < 3; request += 1) {
      const response = await server.request("/rpc/threads/send", { method: "POST" });
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("5");
    }
    expect(logged()).toEqual(["error:database unavailable; backing off"]);
    expect(
      sink.events
        .filter((event) => event.message === "http.request.completed")
        .map((event) => event.level),
    ).toEqual(["warn", "warn", "warn"]);
  });
  it("turns the auth library's own 500 during the outage into a 503", async () => {
    const response = await runWithLogContext({}, () =>
      withAuthLibraryFailures(async () => {
        authLibraryLogger().log("error", "INTERNAL_SERVER_ERROR", unreachable());
        return new Response(null, { status: 500 });
      }),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(logged().filter((line) => line.includes("auth.request.failed"))).toEqual([]);
  });
  it("still answers 500 and logs any other failure", async () => {
    const response = await app().request("/boom");
    expect(response.status).toBe(500);
    expect(logged()).toEqual(["error:http.request.failed"]);
  });
  it("answers an RPC procedure that hit it as unavailable, and only that 503 asks for a retry", () => {
    const rpcFailure = (error: unknown) =>
      runWithLogContext({}, () => {
        let thrown: unknown;
        try {
          handleRpcError(error, ["threads", "send"]);
        } catch (caught) {
          thrown = caught;
        }
        return { thrown, retry: requestHitDatabaseOutage() };
      });
    const outage = rpcFailure(unreachable());
    expect(outage.thrown).toBeInstanceOf(ORPCError);
    expect(outage.thrown).toMatchObject({ code: "SERVICE_UNAVAILABLE", status: 503 });
    expect(outage.retry).toBe(true);
    const provider = rpcFailure(new SandboxUnavailableError());
    expect(provider.thrown).toMatchObject({ status: 503 });
    expect(provider.retry).toBe(false);
  });
});
