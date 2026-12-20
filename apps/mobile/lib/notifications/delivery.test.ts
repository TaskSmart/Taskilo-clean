import { deferred } from "@rakazo/core/test-async";
import { beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({
  managed: false,
  host: "https://first.example",
  saved: null as string | null,
  configured: true,
}));
vi.mock("../api/api", () => ({ currentApiBase: () => phone.host }));
vi.mock("../api/endpoint", () => ({ isManagedDistribution: () => phone.managed }));
vi.mock("expo-constants", () => ({
  default: {
    easConfig: { projectId: "example" },
    expoConfig: {
      extra: {
        get androidRemoteNotifications() {
          return phone.configured;
        },
      },
    },
  },
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-secure-store", () => ({
  getItem: () => phone.saved,
  setItem: (_key: string, value: string) => {
    phone.saved = value;
  },
}));
beforeEach(() => {
  vi.resetModules();
  Object.assign(phone, {
    managed: false,
    host: "https://first.example",
    saved: null,
    configured: true,
  });
});
it("keeps self-hosted delivery on this phone until opted in for this specific server", async () => {
  const { localOnly, setLocalOnly } = await import("./delivery");
  expect(localOnly()).toBe(true);
  await setLocalOnly(false);
  expect(localOnly()).toBe(false);
  phone.host = "https://second.example";
  expect(localOnly()).toBe(true);
});
it("enables managed delivery only when configured and honors a saved opt-out after restart", async () => {
  phone.managed = true;
  const { localOnly, setLocalOnly } = await import("./delivery");
  expect(localOnly()).toBe(false);
  phone.configured = false;
  expect(localOnly()).toBe(true);
  phone.configured = true;
  await setLocalOnly(true);
  vi.resetModules();
  expect((await import("./delivery")).localOnly()).toBe(true);
});
it("blocks new registrations immediately and drains pending sends before revoking", async () => {
  phone.managed = true;
  const { remoteRegistration, setLocalOnly } = await import("./delivery");
  const sent = deferred<void>();
  const order: string[] = [];
  const first = remoteRegistration(async () => {
    await sent.promise;
    order.push("registered");
  });
  const stopped = setLocalOnly(true).then(() => order.push("revoked"));
  await remoteRegistration(async () => {
    order.push("late");
  });
  sent.resolve();
  await Promise.all([first, stopped]);
  expect(order).toEqual(["registered", "revoked"]);
});
