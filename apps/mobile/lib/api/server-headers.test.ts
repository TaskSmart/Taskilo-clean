import { deferred } from "@rakazo/core/test-async";
import { afterEach } from "vitest";

vi.mock("../settings/ai-consent", () => ({ promptAiConsent: vi.fn() }));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import * as SecureStore from "expo-secure-store";

import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({
  values: new Map<string, string>(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));

import { passwordResetCapabilities } from "../auth/api-auth.js";

import { authHeaders, currentApiBase } from "./api.js";

import { loadApiBase, resetApiBase, saveApiBase } from "./api-server.js";

import { probeApiBase } from "./endpoint.js";

import { fetchServer, serverHeaders, serverHeadersForUrl } from "./server-headers.js";

vi.mock("expo-secure-store", () => ({
  getItemAsync: storage.get,
  setItemAsync: storage.set,
  deleteItemAsync: storage.remove,
}));

const base = "https://app.example.com";

vi.mock("../notifications/live-notifications.js", () => ({
  resumeLiveNotifications: vi.fn(async () => undefined),
  stopLiveNotifications: vi.fn(async () => undefined),
}));

vi.mock("./network-cache.js", () => ({ clearNetworkCache: vi.fn() }));

const SERVER = "https://rakazo.example.test";

const ACCESS = { "CF-Access-Client-Id": "id.access", "CF-Access-Client-Secret": "secret" };

const store = storage.values;

beforeEach(() => {
  vi.resetModules();
  storage.values.clear();
  storage.get.mockReset().mockImplementation(async (key) => storage.values.get(key) ?? null);
  storage.set.mockReset().mockImplementation(async (key, value) => {
    storage.values.set(key, value);
  });
  storage.remove.mockReset().mockImplementation(async (key) => {
    storage.values.delete(key);
  });
});

describe("native server credentials", () => {
  it("persists only in secure storage, reloads for the same origin and never follows redirects", async () => {
    const headers = await import("./server-headers");
    expect(await headers.saveServerHeaders(base, { "X-Access": "fake" })).toBe(true);
    const fetch = vi.fn().mockResolvedValue(new Response());
    await headers.fetchServer(
      `${base}/rpc/me`,
      { headers: { authorization: "Bearer fake-session" } },
      base,
      fetch,
    );
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      redirect: "error",
      headers: { authorization: "Bearer fake-session", "x-access": "fake" },
    });
    expect(headers.serverHeadersForUrl("https://external.example.com", base)).toEqual({});
    await headers.fetchServer(
      "https://external.example.com",
      { headers: { "X-Access": "fake" } },
      base,
      fetch,
    );
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ headers: {} });
    vi.resetModules();
    const reloaded = await import("./server-headers");
    await reloaded.loadServerHeaders(base);
    expect(reloaded.serverHeaders(base)).toEqual({ "X-Access": "fake" });
    await reloaded.loadServerHeaders("https://other.example.com");
    expect(reloaded.serverHeaders("https://other.example.com")).toEqual({});
  });
  it("keeps saved credentials on failed replacement and rejects unsafe input before writing", async () => {
    const headers = await import("./server-headers");
    await headers.saveServerHeaders(base, { "X-Access": "fake-old" });
    storage.set.mockRejectedValueOnce(new Error("storage unavailable"));
    expect(await headers.saveServerHeaders(base, { "X-Access": "fake-new" })).toBe(false);
    expect(headers.serverHeaders(base)).toEqual({ "X-Access": "fake-old" });
    storage.set.mockClear();
    expect(await headers.saveServerHeaders("http://192.168.1.7", { "X-Access": "fake" })).toBe(
      false,
    );
    expect(await headers.saveServerHeaders(base, { authorization: "fake" })).toBe(false);
    expect(storage.set).not.toHaveBeenCalled();
    await headers.saveServerHeaders(base, {});
    expect(headers.serverHeaders(base)).toEqual({});
  });
  it("does not let a delayed load overwrite a newer committed save", async () => {
    let finish!: (value: string) => void;
    storage.get.mockImplementationOnce(() => {
      const pendingResult = deferred<string>();
      finish = pendingResult.resolve;
      return pendingResult.promise;
    });
    const headers = await import("./server-headers");
    const loading = headers.loadServerHeaders(base);
    await headers.saveServerHeaders(base, { "X-Access": "fake-new" });
    finish(JSON.stringify({ apiBase: base, headers: { "X-Access": "fake-old" } }));
    await loading;
    expect(headers.serverHeaders(base)).toEqual({ "X-Access": "fake-new" });
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetApiBase();
});

describe("server request headers", () => {
  it("rejects redirects even without saved server headers", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}"),
    );
    const init = { method: "POST", headers: { origin: "rakazo://" } };
    await fetchServer(SERVER, init, SERVER, fetchImpl);
    expect(fetchImpl.mock.calls[0]?.[1]).toEqual({ ...init, redirect: "error" });
    await saveApiBase(SERVER, ACCESS);
    await fetchServer(`${SERVER}/rpc/me`, { ...init, redirect: "follow" }, SERVER, fetchImpl);
    expect(fetchImpl.mock.calls[1]?.[1]?.redirect).toBe("error");
    expect(new Headers(fetchImpl.mock.calls[1]?.[1]?.headers).get("cf-access-client-secret")).toBe(
      "secret",
    );
    await fetchServer("https://other.example/rpc", init, SERVER, fetchImpl);
    expect(fetchImpl.mock.calls[2]?.[1]).toEqual({ ...init, redirect: "error" });
    expect(serverHeadersForUrl("http://rakazo.example.test/rpc", SERVER)).toEqual({});
    expect(serverHeadersForUrl(`${SERVER}:8443/rpc`, SERVER)).toEqual({});
  });
  it("sends saved headers only to the server they were saved for", async () => {
    await expect(saveApiBase(SERVER, ACCESS)).resolves.toEqual({ ok: true, url: SERVER });
    expect(serverHeaders(currentApiBase())).toEqual(ACCESS);
    const captured = await authHeaders(null);
    expect(captured).toMatchObject(ACCESS);
    const send = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}"),
    );
    await fetchServer("https://other.example.test/rpc", { headers: captured }, SERVER, send);
    expect(new Headers(send.mock.calls[0]?.[1]?.headers).has("CF-Access-Client-Secret")).toBe(
      false,
    );
    expect(serverHeadersForUrl(`${SERVER}/rpc/me`, currentApiBase())).toEqual(ACCESS);
    expect(serverHeadersForUrl("https://rakazo.example.test.evil/rpc", SERVER)).toEqual({});
    expect(serverHeadersForUrl("https://other.example.test/rpc", SERVER)).toEqual({});
  });
  it("adds them to unauthenticated auth requests without replacing the caller's own", async () => {
    await saveApiBase(SERVER, ACCESS);
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ passwordReset: false, sso: [] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    await passwordResetCapabilities().catch(() => undefined);
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get("cf-access-client-id")).toBe("id.access");
    expect(headers.get("origin")).toBe("rakazo://");
  });
  it("restores saved headers on launch and drops them for another server", async () => {
    await saveApiBase(SERVER, ACCESS);
    await loadApiBase();
    expect(serverHeaders(currentApiBase())).toEqual(ACCESS);
    await saveApiBase("https://second.example.test");
    expect(await authHeaders(null)).not.toHaveProperty("CF-Access-Client-Id");
    expect(store.has("rakazo.server_headers")).toBe(false);
  });
  it("restores headers if saving the endpoint fails", async () => {
    await saveApiBase(SERVER, ACCESS);
    vi.mocked(SecureStore.setItemAsync)
      .mockImplementationOnce(async (key, value) => {
        store.set(key, value);
      })
      .mockRejectedValueOnce(new Error("Storage unavailable"));
    await expect(saveApiBase(SERVER, { "X-Access": "replacement" })).resolves.toMatchObject({
      ok: false,
    });
    expect(serverHeaders(SERVER)).toEqual(ACCESS);
  });
  it("does not claim to reset when deleting headers fails", async () => {
    await saveApiBase(SERVER, ACCESS);
    vi.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
      if (key === "rakazo.server_headers") throw new Error("Storage unavailable");
      store.delete(key);
    });
    await expect(resetApiBase()).resolves.toMatchObject({ ok: false });
    expect(currentApiBase()).toBe(SERVER);
    expect(serverHeaders(SERVER)).toEqual(ACCESS);
  });
  it("ignores a damaged saved value", async () => {
    store.set("rakazo.api_base", SERVER);
    store.set(
      "rakazo.server_headers",
      JSON.stringify({ apiBase: SERVER, headers: { origin: "x" } }),
    );
    await loadApiBase();
    expect(serverHeaders(SERVER)).toEqual({});
  });
  it("checks a new server with the headers it will use", async () => {
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ json: { ok: true } })),
    );
    await probeApiBase(SERVER, fetchImpl as typeof fetch, ACCESS);
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toMatchObject({
      ...ACCESS,
      origin: "rakazo://",
    });
  });
});
