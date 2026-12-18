import type { DesktopSetup } from "@rakazo/contracts";
import type { Session } from "electron";
import { expect, it, vi } from "vitest";
import { installServerHeaders } from "./server-request-headers.js";

type Listener = Parameters<Session["webRequest"]["onBeforeSendHeaders"]>[0];
it("injects only into the selected app origin and removes inherited credentials from redirects, popups and old selections", () => {
  let listener!: NonNullable<Listener>;
  let setup: DesktopSetup | null = {
    mode: "existing",
    serverUrl: "https://app.example.com",
    headers: { "X-Access": "fake-access" },
  };
  const onBeforeSendHeaders = vi.fn((_filter, callback: Listener) => {
    listener = callback!;
  });
  installServerHeaders(
    { webRequest: { onBeforeSendHeaders } } as unknown as Pick<Session, "webRequest">,
    () => setup,
    () => 42,
  );
  const send = (overrides: Record<string, unknown> = {}) => {
    const callback = vi.fn();
    listener(
      {
        url: "https://app.example.com/rpc/me",
        webContentsId: 42,
        resourceType: "xhr",
        frame: { url: "https://app.example.com/app" },
        requestHeaders: { "Content-Type": "application/json", "x-access": "inherited" },
        ...overrides,
      } as unknown as Parameters<typeof listener>[0],
      callback,
    );
    return callback.mock.calls[0]?.[0].requestHeaders;
  };
  expect(send()).toEqual({ "Content-Type": "application/json", "X-Access": "fake-access" });
  expect(send({ url: "https://external.example.com" })).toEqual({
    "Content-Type": "application/json",
  });
  expect(send({ webContentsId: 43 })).toEqual({ "Content-Type": "application/json" });
  expect(send({ webContentsId: -1 })).toEqual({ "Content-Type": "application/json" });
  expect(
    send({ webContentsId: -1, frame: null, requestHeaders: { "X-Access": "fake-access" } }),
  ).toEqual({ "X-Access": "fake-access" });
  expect(
    send({
      webContentsId: -1,
      frame: null,
      url: "https://external.example.com",
      requestHeaders: { "X-Access": "fake-access" },
    }),
  ).toEqual({});
  expect(send({ frame: { url: "https://untrusted.example.com/frame" } })).toEqual({
    "Content-Type": "application/json",
  });
  expect(send({ resourceType: "mainFrame", frame: null })).toHaveProperty(
    "X-Access",
    "fake-access",
  );
  setup = {
    mode: "existing",
    serverUrl: "https://new.example.com",
    headers: { "X-New": "fake-new" },
  };
  expect(send()).toEqual({ "Content-Type": "application/json" });
  expect(
    send({ url: "https://new.example.com/rpc/me", frame: { url: "https://new.example.com" } }),
  ).toEqual({ "Content-Type": "application/json", "X-New": "fake-new" });
  setup = null;
  expect(send({ requestHeaders: { "x-new": "inherited" } })).toEqual({});
});
