import { deferred } from "@rakazo/core/test-async";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ owner: "server/session-a", capture: vi.fn() }));
vi.mock("./api/api", () => ({ captureApiRequestContext: mocks.capture }));
vi.mock("./api-request-owner", () => ({ mobileRequestOwner: () => mocks.owner }));

import { createMobileUserDevices } from "./user-devices";

const context = {
  apiBase: "https://api.example.test",
  headers: {
    authorization: "Bearer synthetic",
    "x-rakazo-space-id": "old-space",
    "x-private-access": "synthetic-access",
  },
};
const device = { deviceId: "device_1", name: "Test Mac", connected: false };
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  mocks.owner = "server/session-a";
  mocks.capture.mockReset().mockResolvedValue(context);
  fetchMock
    .mockReset()
    .mockImplementation(async (_input, init) =>
      init?.method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ devices: [device] }),
    );
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
it("pins bearer and server headers and keeps account requests independent of Space", async () => {
  const controller = createMobileUserDevices();
  await controller.load();
  await controller.remove(device.deviceId);
  expect(mocks.capture).toHaveBeenCalledOnce();
  for (const [url, init] of fetchMock.mock.calls) {
    expect(new URL(String(url)).origin).toBe(context.apiBase);
    expect(init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store" });
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer synthetic");
    expect(headers.get("x-private-access")).toBe("synthetic-access");
    expect(headers.get("origin")).toBe("rakazo://");
    expect(headers.has("x-rakazo-space-id")).toBe(false);
  }
  controller.dispose();
});
it("does not send after its captured owner changes", async () => {
  const controller = createMobileUserDevices();
  mocks.owner = "server/session-b";
  await controller.load();
  expect(fetchMock).not.toHaveBeenCalled();
  controller.dispose();
});
it("checks ownership again after credential loading", async () => {
  let resolve!: (value: typeof context) => void;
  mocks.capture.mockImplementation(() => {
    const pendingResult = deferred<typeof context>();
    resolve = pendingResult.resolve;
    return pendingResult.promise;
  });
  const controller = createMobileUserDevices();
  const pending = controller.load();
  mocks.owner = "server/session-b";
  resolve(context);
  await pending;
  expect(fetchMock).not.toHaveBeenCalled();
  controller.dispose();
});
it("never falls back to cookie identity without a captured bearer", async () => {
  mocks.capture.mockResolvedValue({ ...context, headers: {} });
  const controller = createMobileUserDevices();
  await controller.load();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(controller.getSnapshot().reload).toBe(true);
  controller.dispose();
});
it("rejects nonsecure and path-bearing server origins", async () => {
  for (const apiBase of ["http://remote.example.test", "https://api.example.test/path"]) {
    mocks.capture.mockResolvedValue({ ...context, apiBase });
    const controller = createMobileUserDevices();
    await controller.load();
    expect(fetchMock).not.toHaveBeenCalled();
    controller.dispose();
  }
});
it("recaptures a failed credential read only after explicit Reload", async () => {
  mocks.capture.mockRejectedValueOnce(new Error("locked"));
  const controller = createMobileUserDevices();
  await controller.load();
  expect(fetchMock).not.toHaveBeenCalled();
  await controller.load();
  expect(mocks.capture).toHaveBeenCalledTimes(2);
  expect(controller.getSnapshot().devices).toEqual([device]);
  controller.dispose();
});
