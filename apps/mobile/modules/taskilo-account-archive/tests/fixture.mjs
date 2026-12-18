import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import http from "node:http";

const requests = [];
const target = http.createServer((req, res) => {
  requests.push({ target: true, path: req.url, access: req.headers["x-access-key"] });
  req.resume();
  res.end("Unexpected redirect");
});
await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path === "/stats") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(requests));
    return;
  }
  requests.push({ path, method: req.method, cookie: req.headers.cookie ?? "" });
  if (path === "/redirect") {
    res.writeHead(307, { location: `http://127.0.0.1:${target.address().port}/redirect-target` });
    res.end();
    req.resume();
    return;
  }
  req.on("error", () => {});
  if (path === "/upload") {
    let bytes = 0;
    const hash = createHash("sha256");
    try {
      for await (const data of req) {
        bytes += data.length;
        hash.update(data);
      }
    } catch {
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        bytes,
        hash: hash.digest("hex"),
        access: req.headers["x-access-key"],
        space: req.headers["x-rakazo-space-id"],
        cookie: req.headers.cookie ?? "",
      }),
    );
    return;
  }
  req.resume();
  if (path === "/error") {
    res.writeHead(503, { "content-type": "application/json" });
    res.end('{"error":"Cleanup pending"}');
    return;
  }
  if (path === "/overflow") {
    res.writeHead(503, { "content-length": 65537 });
    res.end(Buffer.alloc(65537));
    return;
  }
  if (path === "/chunked-overflow") {
    res.writeHead(503);
    res.write(Buffer.alloc(32768));
    res.end(Buffer.alloc(32769));
    return;
  }
  if (path === "/large-zip-header") {
    res.writeHead(200, { "content-type": "application/zip", "content-length": 4 * 1024 ** 3 + 1 });
    res.end("PK\x03\x04");
    return;
  }
  if (path === "/wrong-type") {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<html>gateway</html>");
    return;
  }
  if (path === "/not-zip") {
    res.writeHead(200, { "content-type": "application/zip" });
    res.end("not a zip");
    return;
  }
  res.writeHead(200, {
    "content-type": "application/zip",
    ...(path === "/set-cookie" ? { "set-cookie": "old-session=synthetic; Path=/" } : {}),
  });
  res.write(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (path === "/slow") {
    const timer = setInterval(() => res.write(Buffer.alloc(16384)), 20);
    res.on("close", () => clearInterval(timer));
    return;
  }
  res.end(Buffer.alloc(3 * 1024 * 1024, 0x23));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
await writeFile(process.argv[2], `http://127.0.0.1:${server.address().port}`);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.closeAllConnections();
    target.closeAllConnections();
    server.close();
    target.close();
  });
