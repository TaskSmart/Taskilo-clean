// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ onError: (() => {}) as () => void }));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({}),
  requireNativeView:
    () =>
    ({
      uri,
      onLoadError,
      accessibilityLabel,
    }: {
      uri: string;
      onLoadError: () => void;
      accessibilityLabel: string;
    }) => {
      native.onError = onLoadError;
      return <section data-testid="native-video" data-uri={uri} aria-label={accessibilityLabel} />;
    },
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: () => ({}),
  useMobileTokens: () => ({}),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));

import { VideoFilePlayer } from "../components/video-file-player";

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function render(uri = "file:///cache/first.mp4") {
  return act(async () => root.render(<VideoFilePlayer uri={uri} name="Report.mp4" />));
}
it("passes only the downloaded local file to the system viewer", async () => {
  await render();
  expect(host.querySelector('[data-testid="native-video"]')?.getAttribute("data-uri")).toBe(
    "file:///cache/first.mp4",
  );
  expect(host.querySelector('[aria-label="Report.mp4"]')).not.toBeNull();
});
it.each([
  "https://example.test/report.mp4",
  "file://remote/path.mp4",
  "content://external/file.mp4",
])("refuses a non-local source %s", async (uri) => {
  await render(uri);
  expect(host.querySelector('[data-testid="native-video"]')).toBeNull();
  expect(host.textContent).toContain("Could not play that clip.");
});
it("contains a load error and starts fresh when another video opens", async () => {
  await render();
  const oldError = native.onError;
  await act(async () => oldError());
  expect(host.textContent).toContain("Could not play that clip.");
  await render("file:///cache/second.mp4");
  expect(host.querySelector('[data-testid="native-video"]')?.getAttribute("data-uri")).toBe(
    "file:///cache/second.mp4",
  );
  await act(async () => oldError());
  expect(host.querySelector('[data-testid="native-video"]')).not.toBeNull();
});
