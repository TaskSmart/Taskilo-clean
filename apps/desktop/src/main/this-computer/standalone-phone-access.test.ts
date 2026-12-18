import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { StandalonePhoneAccess, standalonePhoneAccess } from "./standalone-phone-access.js";

describe("standalone development pairing", () => {
  it("requires an opt-in and matching loopback web and API addresses", () => {
    const url = "http://127.0.0.1:5173";
    const env = {
      RAKAZO_WEB_URL: url,
      RAKAZO_LOCAL_WEB_URL: url,
      API_PROXY_TARGET: "http://127.0.0.1:3100",
    };
    expect(standalonePhoneAccess(env, ".", url)).toBeNull();
    const enabled = { ...env, RAKAZO_DESKTOP_PHONE_PAIRING: "true" };
    expect(standalonePhoneAccess(enabled, ".", url)?.current().mode).toBe("off");
    expect(
      standalonePhoneAccess({ ...enabled, API_PROXY_TARGET: "https://example.test" }, ".", url),
    ).toBeNull();
    expect(
      standalonePhoneAccess({ ...enabled, RAKAZO_WEB_URL: "http://127.0.0.1:4321" }, ".", url),
    ).toBeNull();
  });

  it("listens only after consent and closes streaming connections when disabled", async () => {
    const server = createServer((_request, response) => response.write("open"));
    const access = new StandalonePhoneAccess(async () => server);
    try {
      expect(server.listening).toBe(false);
      await access.update({ mode: "lan" }, "127.0.0.1", 0, () => true);
      expect(access.boundTo("127.0.0.1")).toBe(true);
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Expected a listening socket");
      const response = await fetch(`http://127.0.0.1:${address.port}/`);
      await access.update({ mode: "off" }, null, 0, () => true);
      expect(server.listening).toBe(false);
      await expect(response.text()).rejects.toThrow();
      expect(access.current().mode).toBe("off");
    } finally {
      access.close();
    }
  });

  it("does not bind if the window switched servers while loading", async () => {
    const server = createServer();
    const access = new StandalonePhoneAccess(async () => server);
    await expect(access.update({ mode: "lan" }, "127.0.0.1", 0, () => false)).rejects.toThrow(
      "changed",
    );
    expect(server.listening).toBe(false);
    expect(access.current().mode).toBe("off");
  });
});
