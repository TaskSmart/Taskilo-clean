// @vitest-environment jsdom

import { CoachMapMessageId, CoachMapSession } from "@rakazo/chat-ui/coach-map-session";
import type { CoachMapRequest, MessageBlock } from "@rakazo/contracts";
import { lightTokens } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CoachMapCard } from "./coach-map-card";

const native = vi.hoisted(() => ({
  permission: vi.fn(),
  position: vi.fn(),
  send: vi.fn(),
  platform: { OS: "android" },
}));
vi.mock("./map-enabled", () => ({ androidStreetMapEnabled: () => false }));
vi.mock("react-native", () => ({
  View: "div",
  Text: "span",
  StyleSheet: { create: (styles: unknown) => styles },
  ActivityIndicator: "span",
  Linking: {},
  Platform: native.platform,
}));
vi.mock("../../../lib/appearance/appearance", () => ({ mobileTokens: () => lightTokens }));
vi.mock("../../../lib/native/native", () => ({
  useThemedStyles: (create: () => unknown) => create(),
}));
vi.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: native.permission,
  hasServicesEnabledAsync: async () => true,
  getCurrentPositionAsync: native.position,
  Accuracy: { High: 4 },
}));
vi.mock("../../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({
    title,
    detail,
    value,
    onPress,
  }: {
    title: string;
    detail?: string;
    value?: string;
    onPress?: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {title}
      {detail}
      {value}
    </button>
  ),
}));
vi.mock("../../../lib/query/query", async () => {
  const { useState } = await import("react");
  return {
    useSave: ({
      save,
      onSaved,
    }: {
      save: (input: unknown, send: typeof native.send) => Promise<unknown>;
      onSaved: (value: unknown, input: unknown) => void;
    }) => {
      const [error, setError] = useState<Error>();
      return {
        run: (input: unknown) =>
          void save(input, native.send).then((value) => onSaved(value, input), setError),
        error,
      };
    },
  };
});
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(<CoachMapCard botId="bot" request={{ intent: "position" }} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  native.platform.OS = "android";
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
async function tapLast() {
  await act(async () => {
    container
      .querySelectorAll("button")
      .item(container.querySelectorAll("button").length - 1)
      .click();
  });
}
async function tapButton(label: string, card = container) {
  const button = [...card.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!button) throw new Error(`Button missing: ${label}`);
  await act(async () => button.click());
}
it("keeps a refused location on device and never starts GPS", async () => {
  expect(native.permission).not.toHaveBeenCalled();
  native.permission.mockResolvedValue({ granted: false });
  await tapLast();
  await vi.waitFor(() => expect(container.textContent).toContain("Settings"));
  expect(native.position).not.toHaveBeenCalled();
  expect(native.send).not.toHaveBeenCalled();
});
it("sends a single fix without extra sensor data and clears the displayed answer", async () => {
  native.permission.mockResolvedValue({ granted: true });
  native.position.mockResolvedValue({
    coords: { latitude: 10, longitude: 20, altitude: 550, speed: 3 },
  });
  native.send.mockResolvedValue({
    status: "ready",
    address: "Example place",
    places: [],
    attribution: "",
  });
  await tapLast();
  await vi.waitFor(() => expect(container.textContent).toContain("Example place"));
  expect(native.send).toHaveBeenCalledWith("coach/location", {
    botId: "bot",
    request: { intent: "position" },
    origin: { latitude: 10, longitude: 20 },
  });
  await tapLast();
  expect(container.textContent).not.toContain("Example place");
  expect(native.position).toHaveBeenCalledTimes(1);
});

function card(id: string) {
  return container.querySelector<HTMLDivElement>(`[data-card="${id}"]`) as HTMLDivElement;
}
async function renderMapChat(requests: [string, CoachMapRequest][]) {
  const messages = requests.map(([id, map]) => ({
    id,
    role: "bot",
    blocks: [
      { kind: "coach_summary", date: "2026-12-21", view: "map", map },
    ] satisfies MessageBlock[],
  }));
  await act(async () =>
    root.render(
      <CoachMapSession messages={messages}>
        {requests.map(([id, request]) => (
          <CoachMapMessageId.Provider key={id} value={id}>
            <div data-card={id}>
              <CoachMapCard botId="bot" request={request} />
            </div>
          </CoachMapMessageId.Provider>
        ))}
      </CoachMapSession>,
    ),
  );
}
it("routes an ordinal follow-up to its preceding list even when a later list is loaded first", async () => {
  const point = { latitude: 10, longitude: 20 };
  const first = {
    id: "first",
    name: "First Café",
    point,
    address: "",
    link: "https://example.test/first",
    credits: [],
  };
  const second = {
    ...first,
    id: "second",
    name: "Second Café",
    link: "https://example.test/second",
  };
  const park = { ...first, id: "park", name: "Park", link: "https://example.test/park" };
  const requests: [string, CoachMapRequest][] = [
    ["cafes", { intent: "search", query: "cafés" }],
    ["directions", { intent: "directions", placeNumber: 2 }],
    ["parks", { intent: "park" }],
  ];
  native.permission.mockResolvedValue({ granted: true });
  native.position.mockResolvedValue({ coords: point });
  native.send
    .mockResolvedValueOnce({ status: "ready", attribution: "", places: [first, second] })
    .mockResolvedValueOnce({ status: "ready", attribution: "", places: [first, park] })
    .mockResolvedValueOnce({
      status: "ready",
      attribution: "",
      places: [second],
      route: {
        meters: 620,
        seconds: 480,
        points: [point, point],
        warnings: [],
        steps: ["Turn left."],
      },
    });
  await renderMapChat(requests);
  for (const id of ["cafes", "parks", "directions"]) {
    await tapButton("Use location once", card(id));
  }
  expect(native.send).toHaveBeenLastCalledWith("coach/location", {
    botId: "bot",
    origin: point,
    request: { intent: "directions" },
    selectedPlaceId: "second",
  });
  expect(container.textContent).toContain("8 min walk");
  expect(container.textContent).toContain("0.62 km");
  await tapButton("Show steps");
  expect(container.textContent).toContain("Turn left.");
});
it("keeps an ordinal from retargeting after its place list is cleared and loaded again", async () => {
  const point = { latitude: 10, longitude: 20 };
  const place = {
    id: "old",
    name: "Original Café",
    point,
    address: "",
    link: "https://example.test/old",
    credits: [],
  };
  native.permission.mockResolvedValue({ granted: true });
  native.position.mockResolvedValue({ coords: point });
  native.send
    .mockResolvedValueOnce({ status: "ready", attribution: "", places: [place] })
    .mockResolvedValueOnce({
      status: "ready",
      attribution: "",
      places: [{ ...place, id: "new", name: "New Café" }],
    });
  await renderMapChat([
    ["cafes", { intent: "search", query: "cafés" }],
    ["directions", { intent: "directions", placeNumber: 1 }],
  ]);
  await tapButton("Use location once", card("cafes"));
  expect(card("directions").textContent).toContain("Original Café");
  await tapButton("Clear location", card("cafes"));
  await tapButton("Use location once", card("cafes"));
  expect(card("directions").textContent).not.toContain("New Café");
  expect(card("directions").textContent).toContain("ask for a destination by name");
});
it("removes a follow-up's steps when the source route is cleared", async () => {
  const point = { latitude: 10, longitude: 20 };
  native.permission.mockResolvedValue({ granted: true });
  native.position.mockResolvedValue({ coords: point });
  native.send.mockResolvedValue({
    status: "ready",
    attribution: "",
    places: [],
    route: {
      meters: 620,
      seconds: 480,
      points: [point, point],
      warnings: [],
      steps: ["Turn left."],
    },
  });
  await renderMapChat([
    ["directions", { intent: "directions", query: "Museum" }],
    ["steps", { intent: "route_steps" }],
  ]);
  await tapButton("Use location once", card("directions"));
  expect(card("steps").textContent).toContain("Turn left.");
  await tapButton("Clear location", card("directions"));
  expect(card("steps").textContent).toContain("Load a route first.");
});

it("requests iOS results and keeps an older server response off the iOS map", async () => {
  native.platform.OS = "ios";
  native.permission.mockResolvedValue({ granted: true });
  native.position.mockResolvedValue({ coords: { latitude: 10, longitude: 20 } });
  native.send.mockResolvedValue({
    status: "ready",
    address: "Legacy provider address",
    link: "https://example.com/legacy",
    places: [],
    attribution: "Legacy provider",
  });
  await tapLast();
  expect(native.send).toHaveBeenCalledWith(
    "coach/locationIos",
    expect.objectContaining({ origin: { latitude: 10, longitude: 20 } }),
  );
  expect(container.textContent).not.toContain("Legacy provider");
  expect(container.textContent).not.toContain("Open in Maps");
});
