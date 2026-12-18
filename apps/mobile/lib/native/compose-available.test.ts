import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

it("checks native view support without registering adapters and caches each view", async () => {
  vi.resetModules();
  const getViewConfig = vi.fn((_module: string, view: string) => (view === "HostView" ? {} : null));
  vi.stubGlobal("expo", { getViewConfig });
  const { isComposeViewAvailable } = await import("./compose-available");
  expect(isComposeViewAvailable("HostView")).toBe(true);
  expect(isComposeViewAvailable("HostView")).toBe(true);
  expect(isComposeViewAvailable("MissingView")).toBe(false);
  expect(isComposeViewAvailable("MissingView")).toBe(false);
  expect(getViewConfig.mock.calls).toEqual([
    ["ExpoUI", "HostView"],
    ["ExpoUI", "MissingView"],
  ]);
});

it.each(["absent", "older", "throwing"] as const)(
  "fails closed for an %s runtime",
  async (runtime) => {
    vi.resetModules();
    vi.stubGlobal(
      "expo",
      runtime === "absent"
        ? undefined
        : runtime === "older"
          ? {}
          : {
              getViewConfig: () => {
                throw new Error("synthetic unavailable view registry");
              },
            },
    );
    const { isComposeViewAvailable } = await import("./compose-available");
    expect(isComposeViewAvailable("HostView")).toBe(false);
  },
);
