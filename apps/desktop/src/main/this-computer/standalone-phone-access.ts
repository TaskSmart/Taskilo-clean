import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { DesktopPhoneAccessConfig } from "@rakazo/contracts";

function loopbackOrigin(value: string | undefined) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "http:" && url.hostname === "127.0.0.1" && !!url.port && url.origin === value
  );
}

// An unpackaged shell can open an independently started web/API pair. It owns
// only the extra Wi-Fi listener, never the server's Docker or native stack.
export function standalonePhoneAccess(
  env: NodeJS.ProcessEnv,
  webRoot: string,
  localWebUrl: string,
) {
  const api = env.API_PROXY_TARGET;
  if (
    env.RAKAZO_DESKTOP_PHONE_PAIRING !== "true" ||
    env.RAKAZO_WEB_URL !== localWebUrl ||
    env.RAKAZO_LOCAL_WEB_URL !== localWebUrl ||
    !loopbackOrigin(localWebUrl) ||
    !loopbackOrigin(api)
  )
    return null;

  return new StandalonePhoneAccess(async () => {
    const moduleUrl = pathToFileURL(path.join(webRoot, "dist-server", "standalone-server.js"));
    const { createWebServer } = await import(moduleUrl.href);
    return createWebServer(webRoot, {
      API_PROXY_TARGET: api,
      // Keep this temporary listener isolated from the desktop screen proxy.
      SCREEN_PROXY_SECRET: randomBytes(32).toString("hex"),
    });
  });
}

export class StandalonePhoneAccess {
  private config: DesktopPhoneAccessConfig = { mode: "off" };
  private listener: Server | null = null;
  private sockets = new Set<Socket>();

  constructor(private readonly createServer: () => Promise<Server>) {}

  current() {
    return this.config;
  }

  boundTo(ip: string | null) {
    const address = this.listener?.address();
    return !!address && typeof address !== "string" && address.address === ip;
  }

  close() {
    this.config = { mode: "off" };
    this.listener?.close();
    this.listener = null;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
  }

  async update(
    config: DesktopPhoneAccessConfig,
    ip: string | null,
    port: number,
    allowed: () => boolean,
  ) {
    if (config.mode === "lan") {
      if (!ip) throw new Error("No local network address.");
      if (this.boundTo(ip)) return;
      const server = await this.createServer();
      if (!allowed()) throw new Error("The active server changed.");
      server.on("connection", (socket) => {
        this.sockets.add(socket);
        socket.once("close", () => this.sockets.delete(socket));
      });
      const ready = once(server, "listening");
      server.listen({ host: ip, port, exclusive: true });
      await ready;
      if (!allowed()) {
        server.close();
        server.closeAllConnections();
        throw new Error("The active server changed.");
      }
      this.close();
      this.listener = server;
    } else {
      this.close();
    }
    this.config = config;
  }
}
