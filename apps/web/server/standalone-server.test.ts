import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { USER_DEVICE_CONNECT_PATH } from "@rakazo/contracts";
import { CONNECT_APPS_PREVIEW_MARKS, mcpSourcePresetsFor } from "@rakazo/core";
import { afterEach, describe, expect, it } from "vitest";
import { createWebServer, isEntrypoint } from "./standalone-server.js";

const cleanup: (() => Promise<void>)[] = [];
const apiRequests: string[] = [];
afterEach(async () => {
  apiRequests.length = 0;
  await Promise.all(cleanup.splice(0).map((close) => close()));
});

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  return (server.address() as AddressInfo).port;
}

async function start(handler?: http.RequestListener, publicDir?: string, surface?: "admin") {
  const api = http.createServer((req, res) => {
    apiRequests.push(req.url ?? "");
    if (handler) handler(req, res);
    else res.end(JSON.stringify({ url: req.url, headers: req.headers }));
  });
  api.on("upgrade", (_req, socket) => {
    socket.end(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n",
    );
  });
  const apiPort = await listen(api);
  const root = await mkdtemp(path.join(tmpdir(), "rakazo-standalone-web-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  if (publicDir) await cp(publicDir, path.join(root, "dist"), { recursive: true });
  await mkdir(path.join(root, "dist", "assets"), { recursive: true });
  await writeFile(path.join(root, "dist", "index.html"), "<!doctype html><title>app</title>");
  await writeFile(path.join(root, "dist", "assets", "app-1.js"), "export {};");
  await writeFile(path.join(root, "dist", "build-id"), "test\n");
  if (surface === "admin") {
    await mkdir(path.join(root, "dist-admin"));
    await writeFile(
      path.join(root, "dist-admin", "index.html"),
      "<!doctype html><title>admin</title>",
    );
  }
  const web = createWebServer(root, {
    API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
    RAKAZO_HOST: "app.example.test",
    SCREEN_PROXY_SECRET: "test-screen-proxy-secret-0123456789abcdef",
    WEB_SURFACE: surface,
    ADMIN_DASHBOARD_ORIGIN: surface === "admin" ? "https://admin.example.test" : undefined,
    ADMIN_DASHBOARD_PROXY_TOKEN: surface === "admin" ? "fake-admin-proxy-token" : undefined,
  });
  return listen(web);
}

function get(port: number, pathname: string, headers: http.OutgoingHttpHeaders = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>(
    (resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: pathname, headers }, (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            body += chunk;
          });
          response.on("end", () =>
            resolve({ status: response.statusCode ?? 0, headers: response.headers, body }),
          );
        })
        .on("error", reject);
    },
  );
}

function upgrade(port: number, host: string, pathname = USER_DEVICE_CONNECT_PATH) {
  return new Promise<number | undefined>((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: pathname,
      headers: { Host: host, Connection: "Upgrade", Upgrade: "websocket" },
    });
    request.on("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    request.on("response", (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("error", reject);
    request.end();
  });
}

describe("standalone web server", () => {
  it("serves the app with the preview server's headers and SPA fallback", async () => {
    const port = await start();

    const page = await get(port, "/chat/1", { accept: "text/html" });
    expect(page.status).toBe(200);
    expect(page.body).toContain("<title>app</title>");
    expect(page.headers["content-security-policy"]).toContain("default-src");
    expect(page.headers["x-frame-options"]).toBe("SAMEORIGIN");

    const script = await get(port, "/assets/app-1.js");
    expect(script.headers["content-type"]).toBe("text/javascript");
    expect((await get(port, "/assets/gone.js")).status).toBe(404);
    expect((await get(port, "/p/shared")).headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect((await get(port, "/", { host: "evil.example" })).status).toBe(403);
  });

  it("serves every built-in connector logo through the application asset route", async () => {
    const origin = "http://127.0.0.1:5173";
    const port = await start(undefined, path.resolve(import.meta.dirname, "../public"));
    const logos = [...CONNECT_APPS_PREVIEW_MARKS, ...mcpSourcePresetsFor(origin)].map(
      ({ logo, name }) => {
        expect(logo, name).toBeDefined();
        return new URL(logo ?? "", origin).pathname;
      },
    );

    for (const pathname of new Set(logos)) {
      expect(pathname).toMatch(/^\/assets\/integration-logos\//);
      const response = await get(port, pathname);
      expect(response.status, pathname).toBe(200);
      expect(response.headers["content-type"], pathname).toMatch(/^image\//);
    }
  });

  it("forwards API requests with the hop it saw", async () => {
    const port = await start();

    const forwarded = await get(port, "/rpc/ping?x=1", { "x-forwarded-for": "203.0.113.9" });
    const echoed = JSON.parse(forwarded.body) as { url: string; headers: http.IncomingHttpHeaders };
    expect(echoed.url).toBe("/rpc/ping?x=1");
    expect(echoed.headers["x-forwarded-for"]).toBe("203.0.113.9, 127.0.0.1");
    expect(JSON.parse((await get(port, "/api/auth/ok")).body).url).toBe("/api/auth/ok");
  });

  it("serves the admin build and only forwards its authorized API surface", async () => {
    const port = await start(undefined, undefined, "admin");
    const adminPage = await get(port, "/admin?section=people");
    expect(adminPage.body).toContain("<title>admin</title>");
    expect(adminPage.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect((await get(port, "/rpc/adminDashboard/accounts")).status).toBe(200);
    expect((await get(port, "/rpc/adminDashboard/modelSettings")).status).toBe(200);
    expect((await get(port, "/rpc/models/deployment/get")).status).toBe(404);
    expect((await get(port, "/api/auth/get-session")).status).toBe(200);
    expect((await get(port, "/rpc/threads/list")).status).toBe(404);
    expect((await get(port, "/api/auth/sign-up/email")).status).toBe(404);
    expect(apiRequests).toEqual([
      "/rpc/adminDashboard/accounts",
      "/rpc/adminDashboard/modelSettings",
      "/api/auth/get-session",
    ]);
  });

  it("adds the private proxy token only for requests through the admin app", async () => {
    const admin = await start(undefined, undefined, "admin");
    const web = await start();
    const supplied = { "x-taskilo-admin-proxy": "browser-supplied" };
    const adminReply = await get(admin, "/rpc/adminDashboard/accounts", supplied);
    const webReply = await get(web, "/rpc/adminDashboard/accounts", supplied);
    expect(JSON.parse(adminReply.body).headers["x-taskilo-admin-proxy"]).toBe(
      "fake-admin-proxy-token",
    );
    expect(JSON.parse(webReply.body).headers["x-taskilo-admin-proxy"]).toBeUndefined();
  });

  it("accepts admin sign-in requests from the dedicated origin", async () => {
    const port = await start(undefined, undefined, "admin");
    const endpoint = `http://127.0.0.1:${port}/api/auth/sign-in/email-otp`;
    const otherOrigin = await fetch(endpoint, {
      method: "POST",
      headers: { origin: "https://app.example.test" },
    });
    expect(otherOrigin.status).toBe(403);
    expect(apiRequests).toEqual([]);

    const adminOrigin = await fetch(endpoint, {
      method: "POST",
      headers: { origin: "https://admin.example.test" },
    });
    expect(adminOrigin.status).toBe(200);
    expect(apiRequests).toEqual(["/api/auth/sign-in/email-otp"]);
  });

  it.each(["text/event-stream", "application/json"])(
    "closes a truncated %s response instead of leaving the client waiting",
    async (contentType) => {
      let upstream: http.ServerResponse;
      const partial = contentType === "application/json" ? '{"message":' : "data: partial\n\n";
      const port = await start((_req, res) => {
        upstream = res;
        res.writeHead(200, {
          "content-type": contentType,
          ...(contentType === "application/json" ? { "content-length": "100" } : {}),
        });
        res.write(partial);
      });

      const result = await new Promise<{ body: string; complete: boolean }>((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, path: "/rpc/stream" }, (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => {
            body += chunk;
            upstream.destroy();
          });
          response.on("error", () => {});
          response.on("close", () => {
            clearTimeout(timeout);
            resolve({ body, complete: response.complete });
          });
        });
        request.on("error", reject);
        const timeout = setTimeout(() => {
          reject(new Error("The proxy did not close the truncated response"));
          request.destroy();
        }, 1_000);
        cleanup.push(async () => {
          clearTimeout(timeout);
          request.destroy();
        });
      });
      expect(result).toEqual({ body: partial, complete: false });
    },
  );

  it("finishes a normal streamed response", async () => {
    const port = await start((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
      res.end("data: last\n\n");
    });
    expect(await get(port, "/rpc/stream")).toMatchObject({
      status: 200,
      body: "data: first\n\ndata: last\n\n",
    });
  });

  it("returns 502 when the upstream disconnects before sending headers", async () => {
    const port = await start((_req, res) => res.destroy());
    expect((await get(port, "/rpc/ping")).status).toBe(502);
  });

  it("closes the upstream response when the client cancels", async () => {
    let upstreamClosed = false;
    const port = await start((_req, res) => {
      res.on("close", () => {
        upstreamClosed = true;
      });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
    });
    await new Promise<void>((resolve, reject) => {
      const request = http.get({ host: "127.0.0.1", port, path: "/rpc/stream" }, (response) => {
        response.on("error", () => {});
        response.once("data", () => {
          request.destroy();
          resolve();
        });
      });
      request.on("error", reject);
      cleanup.push(async () => {
        request.destroy();
      });
    });
    await expect.poll(() => upstreamClosed).toBe(true);
  });

  it("forwards the device socket only for allowed hosts", async () => {
    const port = await start();

    await expect(upgrade(port, "app.example.test")).resolves.toBe(101);
    await expect(upgrade(port, "evil.example")).resolves.toBe(404);
  });

  it("refuses a screen socket from a disallowed host before asking the API", async () => {
    const port = await start();

    await expect(
      upgrade(port, "evil.example", "/novnc/session/view/1.capability/websockify"),
    ).resolves.toBe(404);
    expect(apiRequests).toEqual([]);
  });
});

it("starts when its install folder is reached through a symlink", async () => {
  const real = await realpath(await mkdtemp(path.join(tmpdir(), "rakazo-standalone-entry-")));
  cleanup.push(() => rm(real, { recursive: true, force: true }));
  const entry = path.join(real, "dist-server", "index.js");
  await mkdir(path.dirname(entry));
  await writeFile(entry, "");
  const link = `${real}-link`;
  await symlink(real, link);
  cleanup.push(() => rm(link, { force: true }));

  const moduleUrl = pathToFileURL(entry).href;
  expect(isEntrypoint(path.join(link, "dist-server", "index.js"), moduleUrl)).toBe(true);
});
