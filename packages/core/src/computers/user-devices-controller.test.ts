import type { UserDeviceSummary } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../primitives/async.test-support.js";
import { UserDevicesController } from "./user-devices-controller.js";

const device: UserDeviceSummary = { deviceId: "device_1", name: "Test computer", connected: true };
function setup() {
  let current = true;
  const request = vi.fn(async (_path: string, init: RequestInit) =>
    init.method === "DELETE"
      ? new Response(null, { status: 204 })
      : Response.json({ devices: [device] }),
  );
  const onRemoved = vi.fn(async (_id: string) => undefined);
  const controller = new UserDevicesController({ current: () => current, request, onRemoved });
  return {
    controller,
    request,
    onRemoved,
    change: () => {
      current = false;
    },
  };
}
describe("account computer settings controller", () => {
  it("loads a strict public list and uses bounded no-redirect requests", async () => {
    const { controller, request } = setup();
    await controller.load();
    expect(controller.getSnapshot()).toMatchObject({
      devices: [device],
      loaded: true,
      pending: false,
      reload: false,
    });
    expect(request).toHaveBeenCalledWith(
      "/api/devices",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
    controller.dispose();
  });
  it.each([
    "oversized",
    "declared-size",
    "malformed",
    "duplicate",
    "secret",
    "too-many",
    "invalid-id",
  ])("rejects %s list responses without exposing raw errors", async (kind) => {
    const { controller, request } = setup();
    request.mockImplementation(async () => {
      if (kind === "oversized") return new Response(" ".repeat(16_385));
      if (kind === "declared-size")
        return new Response("{}", { headers: { "content-length": "17000" } });
      if (kind === "malformed") return new Response("private provider details");
      if (kind === "duplicate") return Response.json({ devices: [device, device] });
      if (kind === "secret") return Response.json({ devices: [{ ...device, token: "secret" }] });
      if (kind === "too-many")
        return Response.json({
          devices: Array.from({ length: 11 }, (_, i) => ({ ...device, deviceId: `device_${i}` })),
        });
      return Response.json({ devices: [{ ...device, deviceId: "../self" }] });
    });
    await controller.load();
    expect(controller.getSnapshot()).toMatchObject({
      devices: [],
      loaded: false,
      reload: true,
      error: "load_failed",
    });
    controller.dispose();
  });
  it("rejects unlisted or arbitrary removal paths", async () => {
    const { controller, request } = setup();
    await controller.load();
    for (const id of ["../self", "unlisted", "device_1?owner=other"])
      expect(await controller.remove(id)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it("refreshes after a confirmed deletion and notifies the local owner once", async () => {
    const { controller, request, onRemoved } = setup();
    await controller.load();
    request.mockImplementation(async (_path, init) =>
      init.method === "DELETE"
        ? new Response(null, { status: 204 })
        : Response.json({ devices: [] }),
    );
    expect(await controller.remove(device.deviceId)).toBe(true);
    expect(request.mock.calls.map(([path, init]) => [path, init.method])).toEqual([
      ["/api/devices", "GET"],
      ["/api/devices/device_1", "DELETE"],
      ["/api/devices", "GET"],
    ]);
    expect(onRemoved).toHaveBeenCalledExactlyOnceWith(device.deviceId);
    expect(controller.getSnapshot().devices).toEqual([]);
    controller.dispose();
  });
  it("requires Reload after a committed deletion whose refresh fails", async () => {
    const { controller, request } = setup();
    await controller.load();
    request.mockImplementation(
      async (_path, init) => new Response(null, { status: init.method === "DELETE" ? 204 : 503 }),
    );
    expect(await controller.remove(device.deviceId)).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ reload: true, error: "load_failed" });
    expect(await controller.remove(device.deviceId)).toBe(false);
    expect(request).toHaveBeenCalledTimes(3);
    request.mockResolvedValue(Response.json({ devices: [] }));
    await controller.load();
    expect(controller.getSnapshot().reload).toBe(false);
    controller.dispose();
  });
  it("never retries an uncertain deletion or treats a 200 as a confirmed delete", async () => {
    const { controller, request, onRemoved } = setup();
    await controller.load();
    request.mockResolvedValue(new Response(null, { status: 200 }));
    expect(await controller.remove(device.deviceId)).toBe(false);
    expect(onRemoved).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ error: "remove_failed", reload: true });
    expect(await controller.remove(device.deviceId)).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
    controller.dispose();
  });
  it("serializes pending loads and removals", async () => {
    const { controller, request } = setup();
    const held = deferred<Response>();
    request.mockImplementation(() => held.promise);
    const first = controller.load();
    await controller.load();
    expect(await controller.remove(device.deviceId)).toBe(false);
    expect(request).toHaveBeenCalledOnce();
    held.resolve(Response.json({ devices: [device] }));
    await first;
    controller.dispose();
  });
  it("ignores a late list after the account changes", async () => {
    const { controller, request, change } = setup();
    const held = deferred<Response>();
    request.mockImplementation(() => held.promise);
    const first = controller.load();
    change();
    held.resolve(Response.json({ devices: [device] }));
    await first;
    expect(controller.getSnapshot().devices).toEqual([]);
    controller.dispose();
  });
  it("does not invoke callbacks or refresh after a deletion finishes for an old owner", async () => {
    const { controller, request, change, onRemoved } = setup();
    await controller.load();
    const held = deferred<Response>();
    request.mockImplementation(() => held.promise);
    const deleting = controller.remove(device.deviceId);
    change();
    held.resolve(new Response(null, { status: 204 }));
    expect(await deleting).toBe(false);
    expect(onRemoved).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(2);
    controller.dispose();
  });
  it("aborts a paused response read on disposal", async () => {
    const { controller, request } = setup();
    const cancel = vi.fn();
    request.mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"devices":'));
          },
          cancel,
        }),
      ),
    );
    const loading = controller.load();
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    controller.dispose();
    await loading;
    expect(cancel).toHaveBeenCalled();
    expect(controller.getSnapshot().devices).toEqual([]);
  });
});
