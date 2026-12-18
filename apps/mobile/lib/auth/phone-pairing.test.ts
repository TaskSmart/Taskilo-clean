vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("../api/network-cache.js", () => ({ clearNetworkCache: vi.fn() }));
vi.mock("../notifications/live-notifications.js", () => ({
  resumeLiveNotifications: vi.fn(async () => undefined),
  stopLiveNotifications: vi.fn(async () => undefined),
}));
vi.mock("../settings/ai-consent", () => ({ promptAiConsent: vi.fn() }));

import * as SecureStore from "expo-secure-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentApiBase } from "../api/api.js";
import { resetApiBase } from "../api/api-server.js";
import * as endpoint from "../api/endpoint.js";
import { clearSessionToken, loadSessionToken, saveSessionToken } from "../api/session.js";
import { pairWithDesktopServer } from "./phone-pairing.js";

const VALID_CODE = "b".repeat(43);

describe("mobile phone pairing", () => {
  const store = new Map<string, string>();

  beforeEach(async () => {
    store.clear();
    vi.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);
    vi.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
      store.set(key, value);
    });
    vi.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
      store.delete(key);
    });
    await clearSessionToken();
    await resetApiBase();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("probes, exchanges the pairing code, switches server, and stores the signed bearer session", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({ url, init });
      if (url.endsWith("/rpc/health")) {
        return new Response(JSON.stringify({ json: { ok: true, version: "1.0.0" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/api/auth/phone-pairing/exchange")) {
        return new Response(
          JSON.stringify({
            confirmationRequired: true,
            user: { id: "user-1", email: "owner@example.test", name: "Owner" },
          }),
          {
            status: 200,
            headers: {
              "content-type": "application/json",
              "set-auth-token": "signed-bearer-token.sig",
            },
          },
        );
      }
      if (url.endsWith("/api/auth/phone-pairing/confirm")) {
        expect(await loadSessionToken()).toBe("signed-bearer-token.sig");
        expect(init?.headers).toMatchObject({ authorization: "Bearer signed-bearer-token.sig" });
        return Response.json({ confirmed: true });
      }
      return new Response("not found", { status: 404 });
    };

    vi.stubGlobal("fetch", fetchImpl);
    const result = await pairWithDesktopServer({
      server: "https://desktop.example.test",
      code: VALID_CODE,
      deviceName: "iPhone",
    });

    expect(result).toEqual({ server: "https://desktop.example.test" });
    expect(currentApiBase()).toBe("https://desktop.example.test");
    expect(await loadSessionToken()).toBe("signed-bearer-token.sig");

    expect(requests.filter((r) => r.url.endsWith("/phone-pairing/confirm"))).toHaveLength(1);
    const exchange = requests.find((r) => r.url.endsWith("/api/auth/phone-pairing/exchange"));
    expect(exchange?.init?.method).toBe("POST");
    expect(exchange?.init?.credentials).toBe("omit");
    expect(exchange?.init?.redirect).toBe("error");
    expect(exchange?.init?.headers).toMatchObject({ origin: "rakazo://" });
    expect(JSON.parse(String(exchange?.init?.body))).toEqual({
      code: VALID_CODE,
      deviceName: "iPhone",
    });
  });

  it("restores the previous server and revokes the issued session if confirmation fails", async () => {
    const original = currentApiBase();
    const server = "https://desktop.example.test";
    const signOut = vi.fn();
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      if (input.endsWith("/rpc/health"))
        return Response.json({ json: { ok: true, version: "1.0.0" } });
      if (input.endsWith("/exchange"))
        return Response.json(
          { confirmationRequired: true },
          { headers: { "set-auth-token": "new-phone.sig" } },
        );
      if (input.endsWith("/sign-out")) signOut(init.headers);
      return Response.json({ confirmed: false });
    });
    await expect(pairWithDesktopServer({ server, code: VALID_CODE })).rejects.toThrow();
    expect(await loadSessionToken()).toBe("");
    expect(currentApiBase()).toBe(original);
    await vi.waitFor(() =>
      expect(signOut).toHaveBeenCalledWith(
        expect.objectContaining({ authorization: "Bearer new-phone.sig" }),
      ),
    );
  });

  it("rejects a managed phone's cross-server QR link before probing the destination", async () => {
    vi.spyOn(endpoint, "isManagedDistribution").mockReturnValue(true);
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await expect(
      pairWithDesktopServer({ server: "https://other.example.test", code: VALID_CODE }),
    ).rejects.toThrow("another server");
    expect(request).not.toHaveBeenCalled();
  });

  it("does not replace an existing account through a link", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    await saveSessionToken("existing-session");
    await expect(
      pairWithDesktopServer({ server: "https://desktop.example.test", code: VALID_CODE }),
    ).rejects.toThrow(/sign out/i);
    expect(request).not.toHaveBeenCalled();
    expect(await loadSessionToken()).toBe("existing-session");
  });
  it("rejects public plain HTTP and invalid codes before making any network request", async () => {
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    await expect(
      pairWithDesktopServer({
        server: "http://example.com",
        code: VALID_CODE,
      }),
    ).rejects.toThrow(/https:\/\//i);

    await expect(
      pairWithDesktopServer({
        server: "https://mac-mini.tail1234.ts.net",
        code: "short",
      }),
    ).rejects.toThrow(/invalid/i);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("leaves the current server and session untouched when exchange rejects a replayed code", async () => {
    const beforeBase = currentApiBase();
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/rpc/health")) {
        return new Response(JSON.stringify({ json: { ok: true, version: "1.0.0" } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          code: "INVALID_PAIRING_CODE",
          message: "This pairing code is invalid or has expired.",
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      );
    };

    vi.stubGlobal("fetch", fetchImpl);
    await expect(
      pairWithDesktopServer({
        server: "https://mac-mini.tail1234.ts.net",
        code: VALID_CODE,
      }),
    ).rejects.toThrow(/invalid|expired/i);

    expect(currentApiBase()).toBe(beforeBase);
    expect(await loadSessionToken()).toBe("");
  });
});
