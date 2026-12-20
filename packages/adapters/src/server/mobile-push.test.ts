import { afterEach, expect, it, vi } from "vitest";
import { createPushDelivery } from "./server-foundation.js";

afterEach(() => vi.unstubAllEnvs());

it("disables remote messages, calls and live cards together on a local-only deployment", async () => {
  vi.stubEnv("MOBILE_PUSH", "off");
  const { notifications, workActivities } = await createPushDelivery({
    prisma: {} as never,
    jobs: {} as never,
    encryptionKey: "offline-push-encryption-key",
    apnsVoip: undefined,
    expoAccessToken: undefined,
  });
  expect(notifications.describe().capabilities.push).toBe(false);
  expect(notifications.incomingCall).toBeUndefined();
  expect(workActivities).toBeUndefined();
});
