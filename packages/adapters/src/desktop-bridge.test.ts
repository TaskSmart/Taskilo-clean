import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startDesktopBridge } from "./desktop-bridge.js";
import { MacDesktopDriver } from "./native-desktop.js";

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});
async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), "taskilo-bridge-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const authorize = vi.fn(async () => true);
  const token = "a".repeat(64);
  const native = new MacDesktopDriver({
    helperPath: "/unused",
    platform: "darwin",
    authorize,
    invoke: async () => ({ screenCapture: false, accessibility: false, locked: false }),
  });
  const bridge = await startDesktopBridge({ token, native, root, authorize });
  cleanups.push(bridge.stop);
  const request = (
    method: string,
    args: unknown[] = [],
    userId = "user",
    headers = {},
    scope = {},
  ) =>
    fetch(`http://127.0.0.1:${bridge.port}/rpc`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({
        method,
        args,
        context: { userId, botId: "bot", spaceId: "space", ...scope },
      }),
    });
  return { request, authorize };
}
describe("private desktop transport", () => {
  it("rejects missing tokens, browser origins and malformed identities", async () => {
    const { request, authorize } = await setup();
    expect((await request("provision", [], "user", { authorization: "" })).status).toBe(403);
    expect(
      (await request("provision", [], "user", { origin: "https://hostile.test" })).status,
    ).toBe(403);
    expect((await request("provision", [], "../outside")).status).toBe(400);
    expect(authorize).not.toHaveBeenCalled();
  });
  it("binds references to their owner and rejects forged paths", async () => {
    const { request } = await setup();
    const ref = (await (await request("provision", [{ botId: "bot", homePath: "/etc" }])).json())
      .result;
    expect(ref.providerRef).toBe(ref.id);
    const restored = { ...ref, id: ref.providerRef };
    expect((await request("listFiles", [restored, ""])).status).toBe(200);
    expect((await request("readFile", [ref, "/etc/passwd"], "other-user")).status).toBe(400);
    expect((await request("provision", [{ botId: "bot" }], "other-user")).status).toBe(400);
    expect(
      (await request("readFile", [{ ...ref, id: "forged", providerRef: "/etc" }, "passwd"])).status,
    ).toBe(400);
  });
  it("pauses shell and file requests until the same lease explicitly returns control", async () => {
    const { request } = await setup();
    const ref = (await (await request("provision", [{ botId: "bot" }])).json()).result;
    expect((await request("setScreenControl", [ref, true, "lease"])).status).toBe(200);
    expect((await request("listFiles", [ref, ""])).status).toBe(400);
    expect((await request("execute", [ref, { argv: ["echo", "must not run"] }])).status).toBe(400);
    expect((await request("setScreenControl", [ref, false, "stale"])).status).toBe(400);
    expect((await request("listFiles", [ref, ""])).status).toBe(400);
    expect((await request("setScreenControl", [ref, false, "lease"])).status).toBe(200);
    expect((await request("listFiles", [ref, ""])).status).toBe(200);
  });
  it("validates and preserves a native expected-application scope", async () => {
    const { request, authorize } = await setup();
    for (const screenApplication of ["Safari", "../outside", "com.apple.Safari;bad", 42])
      expect(
        (await request("provision", [{ botId: "bot" }], "user", {}, { screenApplication })).status,
      ).toBe(400);
    expect(authorize).not.toHaveBeenCalled();
    expect(
      (
        await request(
          "provision",
          [{ botId: "bot" }],
          "user",
          {},
          { screenApplication: "com.apple.Safari" },
        )
      ).status,
    ).toBe(200);
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ screenApplication: "com.apple.Safari" }),
    );
  });
});
