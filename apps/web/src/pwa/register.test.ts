import { describe, expect, it, vi } from "vitest";
import type { RakazoDesktop } from "../lib/platform/desktop.js";
import { registerServiceWorker } from "./register.js";

function host(desktop?: RakazoDesktop) {
  const register = vi.fn(async () => ({}));
  const target = new EventTarget() as EventTarget & Parameters<typeof registerServiceWorker>[0];
  Object.assign(target, {
    navigator: { serviceWorker: { register } },
    rakazoDesktop: desktop,
  });
  return { target, register };
}

describe("registerServiceWorker", () => {
  it("registers after load in production browsers", () => {
    const { target, register } = host();
    registerServiceWorker(target, true);
    expect(register).not.toHaveBeenCalled();
    target.dispatchEvent(new Event("load"));
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("stays off in dev and inside Electron", () => {
    const dev = host();
    registerServiceWorker(dev.target, false);
    dev.target.dispatchEvent(new Event("load"));
    expect(dev.register).not.toHaveBeenCalled();

    const electron = host({} as RakazoDesktop);
    registerServiceWorker(electron.target, true);
    electron.target.dispatchEvent(new Event("load"));
    expect(electron.register).not.toHaveBeenCalled();
  });

  it("does not register a load listener when service worker registration is unavailable", () => {
    const { target } = host();
    Object.assign(target.navigator, { serviceWorker: {} });
    const addEventListener = vi.spyOn(target, "addEventListener");

    registerServiceWorker(target, true);

    expect(addEventListener).not.toHaveBeenCalled();
  });

  it("skips registration if the API disappears before the load event", () => {
    const { target, register } = host();
    const addEventListener = vi.fn<Window["addEventListener"]>();
    registerServiceWorker({ addEventListener, navigator: target.navigator }, true);
    const onLoad = addEventListener.mock.calls[0]?.[1];
    if (typeof onLoad !== "function") throw new Error("Expected a service worker load listener");
    Object.assign(target.navigator, { serviceWorker: {} });

    expect(() => onLoad.call(target, new Event("load"))).not.toThrow();
    expect(register).not.toHaveBeenCalled();
  });
});
