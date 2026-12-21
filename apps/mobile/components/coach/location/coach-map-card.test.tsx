// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CoachMapCard } from "./coach-map-card";

const native = vi.hoisted(() => ({ permission: vi.fn(), position: vi.fn(), send: vi.fn() }));
vi.mock("./map-enabled", () => ({ streetMapEnabled: () => false }));
vi.mock("react-native", () => ({ View: "div", ActivityIndicator: "span", Linking: {} }));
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
    onPress,
  }: {
    title: string;
    detail?: string;
    onPress?: () => void;
  }) => (
    <button type="button" onClick={onPress}>
      {title}
      {detail}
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
      save: (input: undefined, send: typeof native.send) => Promise<unknown>;
      onSaved: (value: unknown) => void;
    }) => {
      const [error, setError] = useState<Error>();
      return { run: () => void save(undefined, native.send).then(onSaved, setError), error };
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
