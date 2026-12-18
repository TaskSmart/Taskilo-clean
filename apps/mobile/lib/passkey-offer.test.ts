import { deferred } from "@rakazo/core/test-async";
import * as SecureStore from "expo-secure-store";
import { Alert } from "react-native";
import { beforeEach, expect, it, vi } from "vitest";
import { fetchMobileJson } from "./api/api";
import { addPasskey, listPasskeys, passkeysAvailable } from "./auth/passkey";
import { offerPasskeyOnce, resetPasskeyOffersForTests } from "./passkey-offer";

const state = vi.hoisted(() => ({
  base: "https://one.example.test",
  generation: 1,
  user: "user-1",
  created: "2026-11-12T10:00:00Z",
  session: "2026-11-12T10:00:01Z",
  saved: new Map<string, string>(),
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(async (key: string) => state.saved.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    state.saved.set(key, value);
  }),
}));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("./i18n/i18n", () => ({ t: (text: string) => text }));
vi.mock("./auth/passkey", () => ({
  addPasskey: vi.fn(async () => true),
  listPasskeys: vi.fn(async () => []),
  passkeysAvailable: vi.fn(async () => true),
}));
vi.mock("./auth/api-auth", () => ({ passwordResetCapabilities: async () => ({}) }));
vi.mock("./api/api", () => ({
  authHeaders: async () => ({ authorization: "Bearer fixture" }),
  beginMobileAuthentication: () => {
    const base = state.base;
    const generation = state.generation;
    return {
      apiBase: base,
      requireCurrent: () => {
        if (base !== state.base || generation !== state.generation) throw new Error("stale");
      },
    };
  },
  fetchMobileJson: vi.fn(async () => ({
    response: { ok: true },
    body: {
      user: { id: state.user, createdAt: state.created },
      session: { createdAt: state.session },
    },
  })),
}));
beforeEach(() => {
  resetPasskeyOffersForTests();
  vi.clearAllMocks();
  state.base = "https://one.example.test";
  state.generation = 1;
  state.user = "user-1";
  state.session = "2026-11-12T10:00:01Z";
  state.saved.clear();
  vi.mocked(passkeysAvailable).mockResolvedValue(true);
  vi.mocked(listPasskeys).mockResolvedValue([]);
});
function actions() {
  return vi.mocked(Alert.alert).mock.calls[0]![2]!;
}
it("offers once for a new account's first supported session", async () => {
  await offerPasskeyOnce("user-1", () => true);
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).toHaveBeenCalledOnce();
  expect(fetchMobileJson).toHaveBeenCalledWith(
    "https://one.example.test/api/auth/get-session",
    expect.objectContaining({
      credentials: "omit",
      headers: expect.objectContaining({ origin: "rakazo://" }),
    }),
  );
  actions()[1]!.onPress!();
  expect(addPasskey).toHaveBeenCalledOnce();
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(expect.any(String), "1");
});
it("does not ask unsupported binaries or accounts with existing keys", async () => {
  vi.mocked(passkeysAvailable).mockResolvedValueOnce(false);
  await offerPasskeyOnce("user-1", () => true);
  expect(fetchMobileJson).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  resetPasskeyOffersForTests();
  vi.mocked(listPasskeys).mockResolvedValueOnce([{ id: "key-1", name: "Phone" }]);
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).not.toHaveBeenCalled();
});
it("skips later sessions and mismatched account responses", async () => {
  state.session = "2026-11-12T12:00:00Z";
  await offerPasskeyOnce("user-1", () => true);
  expect(listPasskeys).not.toHaveBeenCalled();
  resetPasskeyOffersForTests();
  state.session = "2026-11-12T10:00:01Z";
  state.user = "other-user";
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).not.toHaveBeenCalled();
});
it("persists dismissal only for this account and server", async () => {
  await offerPasskeyOnce("user-1", () => true);
  actions()[0]!.onPress!();
  expect(addPasskey).not.toHaveBeenCalled();
  resetPasskeyOffersForTests();
  vi.mocked(Alert.alert).mockClear();
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).not.toHaveBeenCalled();
  state.base = "https://two.example.test";
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).toHaveBeenCalledOnce();
});
it("ignores an alert action after the endpoint or session changes", async () => {
  await offerPasskeyOnce("user-1", () => true);
  const old = actions()[1]!;
  state.generation++;
  old.onPress!();
  expect(addPasskey).not.toHaveBeenCalled();
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
});
it("ignores a stale list response and retries when the original view is active again", async () => {
  let resolve: (value: []) => void = () => undefined;
  const resolveGate = deferred<[]>();
  resolve = resolveGate.resolve;
  vi.mocked(listPasskeys).mockReturnValueOnce(resolveGate.promise);
  const pending = offerPasskeyOnce("user-1", () => true);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  state.base = "https://two.example.test";
  resolve([]);
  await pending;
  expect(Alert.alert).not.toHaveBeenCalled();
  state.base = "https://one.example.test";
  await offerPasskeyOnce("user-1", () => true);
  expect(Alert.alert).toHaveBeenCalledOnce();
});
it("does not show an alert on an inactive view or accept its stale callback", async () => {
  await offerPasskeyOnce("user-1", () => false);
  expect(Alert.alert).not.toHaveBeenCalled();
  let active = true;
  await offerPasskeyOnce("user-1", () => active);
  active = false;
  actions()[1]!.onPress!();
  expect(addPasskey).not.toHaveBeenCalled();
});
