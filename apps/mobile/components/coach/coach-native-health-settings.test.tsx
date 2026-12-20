// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../lib/query/query";
import { NativeCoachHealth } from "./coach-native-health-settings";
import { CoachSummaryCard } from "./coach-summary-card";

const { mocks } = vi.hoisted(() => ({
  mocks: {
    foreground: true,
    owner: "owner-1",
    stored: new Map<string, string>(),
    slowNative: undefined as Promise<void> | undefined,
    imported: vi.fn(),
    read: vi.fn(),
    available: {} as { steps?: number; distanceMeters?: number },
    meals: [] as {
      id: string;
      date: string;
      entry: {
        kind: string;
        name: string;
        time: string;
        items: { name: string; portion: string }[];
      };
    }[],
    saved: [] as { metric: string; source: string; value: number }[],
    slowRead: undefined as Promise<void> | undefined,
    request: undefined as unknown as (metrics: string[]) => Promise<string[]>,
    refusedOnPhone: [] as string[],
  },
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await vi.importActual<typeof import("react")>("react");
  return {
    useRouter: () => ({}),
    useFocusEffect: (effect: () => void) => useEffect(effect, [effect]),
  };
});
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  // A keystore read answers with what was stored when it started.
  getItemAsync: async (key: string) => {
    const value = mocks.stored.get(key) ?? null;
    await mocks.slowRead;
    return value;
  },
  setItemAsync: async (key: string, value: string) => {
    mocks.stored.set(key, value);
  },
}));
vi.mock("../../lib/coach/device-seal", () => ({
  coachDeviceScope: async () => ({ userId: mocks.owner }),
  coachOwnerKey: async (scope: { userId: string }, botId: string) => `${scope.userId}.${botId}`,
}));
vi.mock("./coach-health", () => ({
  coachHealthSource: () => "android",
  coachHealthMetrics: () => ["steps", "distance"],
  coachHealthStoreName: () => "Health Connect",
  requestCoachHealth: (metrics: string[]) => mocks.request(metrics),
  readCoachHealth: async (metrics: string[], date: string) => {
    mocks.read(metrics, date);
    await mocks.slowNative;
    return {
      readings: mocks.available,
      denied: metrics.filter((metric) => mocks.refusedOnPhone.includes(metric)),
    };
  },
}));
vi.mock("../../lib/api/api", () => ({
  rpc: async (path: string) => {
    if (path === "coach/entries") return { entries: mocks.meals, cursor: null };
    if (path === "coach/today")
      return {
        waterMl: 750,
        kcal: mocks.meals.length ? 456 : 0,
        knownItems: mocks.meals.length,
        meals: mocks.meals.length,
        sleepMinutes: 435,
        completedWorkouts: 2,
      };
    if (path === "coach/health/import") mocks.imported();
    return { values: mocks.saved };
  },
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../lib/api/roster-signals", () => ({ refreshCoachReads: () => undefined }));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppForeground: () => mocks.foreground }));
vi.mock("../../lib/coach/units", () => ({
  CoachUnitsProvider: ({ children }: { children: ReactNode }) => children,
  useCoachUnits: () => "metric",
}));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SettingsFooter: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
  SettingsRow: (props: {
    title: string;
    detail?: string;
    value?: string;
    onPress?: () => void;
  }) => (
    <button type="button" data-detail={props.detail} onClick={props.onPress}>
      {props.title}
      {props.value}
    </button>
  ),
  SettingsSwitch: (props: {
    label: string;
    detail?: string;
    value: boolean;
    onChange: (on: boolean) => void;
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={props.label}
      aria-checked={props.value}
      onClick={() => props.onChange(!props.value)}
    >
      {props.detail}
    </button>
  ),
}));
vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  Text: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  queryClient.clear();
  mocks.stored.clear();
  mocks.owner = "owner-1";
  mocks.slowRead = undefined;
  mocks.slowNative = undefined;
  mocks.refusedOnPhone = [];
  mocks.imported.mockClear();
  mocks.read.mockClear();
  mocks.available = {};
  mocks.saved = [];
  mocks.meals = [];
  container.remove();
  vi.unstubAllGlobals();
});

it("answers a hydration question from the daily water log without requesting meals or device readings", async () => {
  await act(async () =>
    root.render(
      <CoachSummaryCard
        botId="bot-1"
        block={{ kind: "coach_summary", view: "hydration", date: "2026-12-13" }}
      />,
    ),
  );
  await vi.waitFor(() => expect(container.textContent).toContain("750 mL"));
  expect(container.textContent).toContain("View water");
  expect(container.textContent).not.toContain("kcal");
  expect(mocks.read).not.toHaveBeenCalled();
});

it("shows the foods, portions and total saved on the requested day in private chat", async () => {
  mocks.meals = [
    {
      id: "m1",
      date: "2026-12-13",
      entry: {
        kind: "meal",
        name: "Lunch",
        time: "12:30",
        items: [
          { name: "Rice", portion: "1 cup" },
          { name: "Beans", portion: "80 g" },
        ],
      },
    },
  ];
  await act(async () =>
    root.render(
      <CoachSummaryCard
        botId="bot-1"
        block={{ kind: "coach_summary", view: "nutrition", date: "2026-12-13" }}
      />,
    ),
  );
  await vi.waitFor(() => expect(container.textContent).toContain("Lunch"));
  const detail = container.querySelector('[data-detail*="Rice"]')?.getAttribute("data-detail");
  expect(detail).toContain("1 cup");
  expect(detail).toContain("Beans (80 g)");
  expect(container.textContent).toContain("456 kcal");
  expect(mocks.read).not.toHaveBeenCalled();
});

it("shows manually logged sleep in chat even with a different phone import", async () => {
  mocks.saved = [{ metric: "sleep", source: "ios", value: 125 }];
  await act(async () =>
    root.render(
      <CoachSummaryCard
        botId="bot-1"
        block={{ kind: "coach_summary", view: "sleep", date: "2026-12-13" }}
      />,
    ),
  );
  await vi.waitFor(() => expect(container.textContent).toContain("7 h 15 min"));
  expect(container.textContent).not.toContain("2 h 5 min");
});

function renderSteps() {
  return act(async () =>
    root.render(
      <CoachSummaryCard
        botId="bot-1"
        block={{ kind: "coach_summary", view: "steps", date: "2026-12-13" }}
      />,
    ),
  );
}

it("shows just the requested live measurement in chat without importing it or adding older totals", async () => {
  mocks.stored.set(
    "coach-health.v2.owner-1.bot-1",
    JSON.stringify({ metrics: ["steps", "distance"] }),
  );
  mocks.available = { steps: 824, distanceMeters: 675 };
  mocks.saved = [{ metric: "steps", source: "ios", value: 215 }];
  await renderSteps();
  await vi.waitFor(() => expect(container.textContent).toContain("824"));
  expect(mocks.read).toHaveBeenCalledWith(["steps"], "2026-12-13");
  expect(container.textContent).not.toContain("215");
  expect(container.textContent).not.toContain("Distance");
  expect(mocks.imported).not.toHaveBeenCalled();
});

it("uses an imported reading without touching the store when this account has not enabled steps", async () => {
  mocks.stored.set("coach-health.v2.owner-2.bot-1", JSON.stringify({ metrics: ["steps"] }));
  mocks.saved = [{ metric: "steps", source: "ios", value: 211 }];
  await renderSteps();
  await vi.waitFor(() => expect(container.textContent).toContain("211"));
  expect(mocks.read).not.toHaveBeenCalled();
});

it("does not display a reading if consent is withdrawn while the device answers", async () => {
  const key = "coach-health.v2.owner-1.bot-1";
  mocks.stored.set(key, JSON.stringify({ metrics: ["steps"] }));
  const answer = deferred();
  mocks.slowNative = answer.promise;
  mocks.available = { steps: 825 };
  await renderSteps();
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalled());
  mocks.stored.delete(key);
  await act(async () => answer.resolve());
  await act(flush);
  await vi.waitFor(() =>
    expect(container.querySelector('[data-detail^="No reading"]')).toBeTruthy(),
  );
  expect(container.textContent).not.toContain("825");
});

it("keeps a refused metric on when the choices are re-read while the phone answers", async () => {
  const render = () =>
    act(async () => root.render(<NativeCoachHealth botId="bot-1" date="2026-12-13" />));
  const steps = () => container.querySelector<HTMLButtonElement>('[aria-label="Steps"]')!;
  const answer = deferred<string[]>();
  mocks.request = () => answer.promise;
  await render();
  await vi.waitFor(() => expect(steps().getAttribute("aria-checked")).toBe("false"));

  await act(async () => steps().click());
  // The system sheet covers the app; closing it brings the app back, which re-reads the choices.
  mocks.foreground = false;
  await render();
  const slowRead = deferred();
  mocks.slowRead = slowRead.promise;
  mocks.foreground = true;
  await render();
  await act(async () => answer.resolve(["steps"]));
  await act(async () => slowRead.resolve());
  await act(flush);

  expect(steps().getAttribute("aria-checked")).toBe("true");
  expect(steps().textContent).toBe("Not allowed in Health Connect");
});

it("requires fresh permission for the same bot id under another owner", async () => {
  const granted = JSON.stringify({ metrics: ["steps"], denied: [] });
  mocks.stored.set("coach-health.bot-1", granted);
  mocks.stored.set("coach-health.v2.owner-1.bot-1", granted);
  mocks.owner = "owner-2";
  await act(async () => root.render(<NativeCoachHealth botId="bot-1" date="2026-12-13" />));
  await vi.waitFor(() =>
    expect(container.querySelector('[aria-label="Steps"]')?.getAttribute("aria-checked")).toBe(
      "false",
    ),
  );
});

it("keeps a refused metric marked after importing the others", async () => {
  mocks.stored.set(
    "coach-health.v2.owner-1.bot-1",
    JSON.stringify({ metrics: ["steps", "distance"], denied: ["steps"] }),
  );
  mocks.refusedOnPhone = ["steps"];
  await act(async () => root.render(<NativeCoachHealth botId="bot-1" date="2026-12-13" />));
  const steps = () => container.querySelector<HTMLButtonElement>('[aria-label="Steps"]')!;
  await vi.waitFor(() => expect(steps().textContent).toBe("Not allowed in Health Connect"));

  const importRow = [...container.querySelectorAll("button")].find(
    (row) => row.textContent === "Import from Health Connect",
  )!;
  await act(async () => importRow.click());
  await act(flush);

  expect(steps().textContent).toBe("Not allowed in Health Connect");
});

it("stops an import when a measurement is turned off during the device read", async () => {
  const key = "coach-health.v2.owner-1.bot-1";
  mocks.stored.set(key, JSON.stringify({ metrics: ["steps"], denied: [] }));
  const answer = deferred();
  mocks.slowNative = answer.promise;
  await act(async () => root.render(<NativeCoachHealth botId="bot-1" date="2026-12-13" />));
  const steps = () => container.querySelector<HTMLButtonElement>('[aria-label="Steps"]')!;
  await vi.waitFor(() => expect(steps().getAttribute("aria-checked")).toBe("true"));
  const row = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Import from Health Connect",
  )!;
  await act(async () => row.click());
  await act(async () => steps().click());
  await act(async () => answer.resolve());
  await act(flush);
  expect(container.textContent).toContain("Health access changed");
  expect(mocks.imported).not.toHaveBeenCalled();
  expect(JSON.parse(mocks.stored.get(key)!).metrics).toEqual([]);
});

it("refreshes a private step card when returning from the health app", async () => {
  mocks.stored.set("coach-health.v2.owner-1.bot-1", JSON.stringify({ metrics: ["steps"] }));
  mocks.available = { steps: 0 };
  await renderSteps();
  await vi.waitFor(() => expect(container.textContent).toContain("Steps0"));
  mocks.foreground = false;
  await renderSteps();
  mocks.available = { steps: 429 };
  mocks.foreground = true;
  await renderSteps();
  await vi.waitFor(() => expect(container.textContent).toContain("Steps429"));
  expect(mocks.imported).not.toHaveBeenCalled();
});
