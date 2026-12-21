import { beforeEach, expect, it, vi } from "vitest";
import {
  changeCoachRun,
  currentCoachRun,
  openCoachRun,
  restoreCoachRun,
  subscribeCoachRun,
} from "./run-draft";

const fake = vi.hoisted(() => ({
  scope: {
    apiBase: "https://example.test",
    userId: "runner",
    spaceId: "personal",
    selectionId: null,
    sessionGeneration: 1,
  },
  task: vi.fn(),
  logout: vi.fn(),
  active: false,
  locked: false,
  generation: 1,
  file: null as unknown,
}));
vi.mock("./run-availability", () => ({ supportsCoachRun: () => true }));
vi.mock("expo-task-manager", () => ({
  defineTask: (_name: string, callback: () => Promise<void>) =>
    fake.task.mockImplementation(callback),
}));
vi.mock("expo-location", () => ({
  Accuracy: { High: 1 },
  ActivityType: { Fitness: 1 },
  requestForegroundPermissionsAsync: async () => ({ granted: true }),
  hasServicesEnabledAsync: async () => true,
  startLocationUpdatesAsync: async () => {
    fake.active = true;
  },
  stopLocationUpdatesAsync: async () => {
    fake.active = false;
  },
  hasStartedLocationUpdatesAsync: async () => fake.active,
}));
vi.mock("../api/session", () => ({
  currentSessionGeneration: () => fake.generation,
  registerSessionDiskCache: (cb: () => void) => fake.logout.mockImplementation(cb),
  saveVerifiedScope: async () => true,
  loadVerifiedScope: async () => (fake.locked ? null : fake.scope),
}));
vi.mock("../api/verified-scope", () => ({
  captureSessionScope: () => {
    const generation = fake.generation;
    return () => generation === fake.generation;
  },
  isVerifiedScopeCurrent: (scope: typeof fake.scope) => scope.sessionGeneration === fake.generation,
}));
vi.mock("./device-seal", () => ({
  coachDeviceScope: async () => fake.scope,
  coachOwnerKey: async (scope: typeof fake.scope) => scope.userId,
  coachSealedFile: () => ({
    read: async () => fake.file,
    write: async (value: unknown) => {
      fake.file = value;
    },
    erase: async () => {
      fake.file = null;
    },
  }),
}));
function sample(timestamp: number, longitude: number) {
  return fake.task({
    data: { locations: [{ timestamp, coords: { longitude, latitude: 0, accuracy: 4 } }] },
  });
}
beforeEach(async () => {
  fake.locked = false;
  fake.generation = 1;
  await fake.logout(false);
  await changeCoachRun("coach", "start");
});
it("records without a mounted screen while locked and restores the same route", async () => {
  const unsubscribe = subscribeCoachRun(vi.fn());
  const draft = currentCoachRun();
  const start = draft?.startedAt ?? 0;
  unsubscribe();
  fake.locked = true;
  await sample(start, 0);
  await sample(start + 5000, 0.0001);
  fake.locked = false;
  await restoreCoachRun(null);
  expect(currentCoachRun()).toMatchObject({
    id: draft?.id,
    activeSince: start,
    points: [{ startsSegment: true }, { startsSegment: false }],
  });
  expect(fake.active).toBe(true);
});
it("rejects callbacks from the old session and stops on logout", async () => {
  fake.locked = true;
  fake.generation++;
  await sample(Date.now(), 0);
  expect(currentCoachRun()).toBeNull();
  expect(fake.file).toMatchObject({ points: [] });
  await fake.logout(false);
  expect(fake.active).toBe(false);
  expect(fake.file).toBeNull();
});
it("never counts locations during pause or after finish", async () => {
  await changeCoachRun("coach", "pause");
  await sample(Date.now(), 0);
  expect(currentCoachRun()?.points).toHaveLength(0);
  await changeCoachRun("coach", "resume");
  await sample(Date.now(), 0.001);
  await changeCoachRun("coach", "finish");
  await sample(Date.now() + 5000, 0.002);
  expect(currentCoachRun()).toMatchObject({
    finished: true,
    activeSince: null,
    points: [{ longitude: 0.001 }],
  });
  expect(fake.active).toBe(false);
});
it("reports an interrupted native recording as paused when returning", async () => {
  fake.active = false;
  await openCoachRun();
  expect(currentCoachRun()?.activeSince).toBeNull();
});
