import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { pipeProxyResponse } from "./proxy-stream.js";

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.reverse()) await close();
  cleanup.length = 0;
});
async function listen(server: http.Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  cleanup.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  return (server.address() as AddressInfo).port;
}
async function start(handler: http.RequestListener) {
  const upstream = http.createServer(handler);
  const upstreamPort = await listen(upstream);
  const proxy = http.createServer((_req, res) => {
    const request = http.get({ host: "127.0.0.1", port: upstreamPort }, (incoming) => {
      res.writeHead(incoming.statusCode ?? 502, incoming.headers);
      pipeProxyResponse(incoming, res);
    });
    request.on("error", () => {
      if (res.headersSent) res.destroy();
      else {
        res.statusCode = 502;
        res.end();
      }
    });
    res.once("close", () => request.destroy());
  });
  return listen(proxy);
}
async function read(port: number, onData?: () => void) {
  return new Promise<{ body: string; complete: boolean }>((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
        onData?.();
      });
      response.on("error", () => {});
      response.on("close", () => {
        clearTimeout(timeout);
        resolve({ body, complete: response.complete });
      });
    });
    const timeout = setTimeout(() => {
      request.destroy();
      reject(new Error("Proxy response did not close"));
    }, 2_000);
    request.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    cleanup.push(() => {
      clearTimeout(timeout);
      request.destroy();
    });
  });
}

describe("proxy response lifecycle", () => {
  it.each(["application/json", "text/event-stream"])(
    "closes a truncated %s response",
    async (contentType) => {
      let upstream: http.ServerResponse | undefined;
      const partial = contentType === "application/json" ? '{"message":' : "data: partial\n\n";
      const port = await start((_req, res) => {
        upstream = res;
        res.writeHead(200, {
          "content-type": contentType,
          ...(contentType === "application/json" ? { "content-length": "100" } : {}),
        });
        res.write(partial);
      });
      expect(await read(port, () => upstream?.destroy())).toEqual({
        body: partial,
        complete: false,
      });
    },
  );

  it("finishes a complete stream", async () => {
    const port = await start((_req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
      res.end("data: last\n\n");
    });
    expect(await read(port)).toEqual({ body: "data: first\n\ndata: last\n\n", complete: true });
  });

  it("closes the upstream when the client cancels", async () => {
    let upstreamClosed = false;
    const port = await start((_req, res) => {
      res.once("close", () => {
        upstreamClosed = true;
      });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("data: first\n\n");
    });
    await new Promise<void>((resolve, reject) => {
      const request = http.get({ host: "127.0.0.1", port }, (response) => {
        response.on("error", () => {});
        response.once("data", () => {
          request.destroy();
          resolve();
        });
      });
      request.on("error", reject);
      cleanup.push(() => {
        request.destroy();
      });
    });
    await expect.poll(() => upstreamClosed).toBe(true);
  });
});
