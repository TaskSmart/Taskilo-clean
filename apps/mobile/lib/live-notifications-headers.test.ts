import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  headers: {} as Record<string, string>,
  native: {
    setSettings: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    setSettingsWithHeaders: undefined as undefined | ReturnType<typeof vi.fn>,
    resumeWithHeaders: undefined as undefined | ReturnType<typeof vi.fn>,
  },
}));
vi.mock("./api/server-headers", () => ({ serverHeaders: () => state.headers }));
vi.mock("expo-secure-store", () => ({
  setItemAsync: vi.fn(async () => {}),
  getItemAsync: vi.fn(async () => null),
}));
vi.mock("expo-modules-core", () => ({ requireNativeModule: () => state.native }));
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => ({ granted: true }) }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  state.headers = {};
  state.native.setSettingsWithHeaders = undefined;
  state.native.resumeWithHeaders = undefined;
});
it("passes access headers through the new encrypted native transport and explicitly clears them when removed", async () => {
  const {
    setLiveNotificationSettings,
    resumeLiveNotifications,
    DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  } = await import("./notifications/live-notifications");
  state.native.setSettingsWithHeaders = vi.fn();
  state.native.resumeWithHeaders = vi.fn();
  state.headers = { "X-Access": "fake" };
  const settings = { ...DEFAULT_LIVE_NOTIFICATION_SETTINGS, liveConnection: true };
  await setLiveNotificationSettings(
    settings,
    "https://app.example.com",
    "fake-token",
    "fake-space",
  );
  expect(state.native.setSettingsWithHeaders).toHaveBeenCalledWith(
    settings,
    "https://app.example.com",
    "fake-token",
    "fake-space",
    state.headers,
  );
  await resumeLiveNotifications("https://app.example.com", "fake-token", "fake-space");
  expect(state.native.resumeWithHeaders).toHaveBeenCalledWith(
    "https://app.example.com",
    "fake-token",
    "fake-space",
    state.headers,
  );
  state.headers = {};
  await resumeLiveNotifications("https://app.example.com", "fake-token", "fake-space");
  expect(state.native.resumeWithHeaders).toHaveBeenLastCalledWith(
    "https://app.example.com",
    "fake-token",
    "fake-space",
    {},
  );
});
it("keeps old native binaries compatible without headers and stops unsupported header sessions", async () => {
  const {
    setLiveNotificationSettings,
    resumeLiveNotifications,
    DEFAULT_LIVE_NOTIFICATION_SETTINGS,
  } = await import("./notifications/live-notifications");
  await resumeLiveNotifications("https://app.example.com", "fake-token", "fake-space");
  expect(state.native.resume).toHaveBeenCalledOnce();
  state.headers = { "X-Access": "fake" };
  await resumeLiveNotifications("https://app.example.com", "fake-token", "fake-space");
  expect(state.native.resume).toHaveBeenCalledOnce();
  expect(state.native.stop).toHaveBeenCalledWith(true);
  await expect(
    setLiveNotificationSettings(
      { ...DEFAULT_LIVE_NOTIFICATION_SETTINGS, liveConnection: true },
      "https://app.example.com",
      "fake-token",
      "fake-space",
    ),
  ).rejects.toThrow("Update the app");
  expect(state.native.setSettings).not.toHaveBeenCalled();
});
