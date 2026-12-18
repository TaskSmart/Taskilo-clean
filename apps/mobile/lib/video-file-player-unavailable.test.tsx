// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
  requireNativeView: () => {
    throw new Error("Missing view must not load");
  },
}));
vi.mock("react-native", () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./native/native", () => ({
  native: {},
  useThemedStyles: () => ({}),
  useMobileTokens: () => ({}),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));

import { VideoFilePlayer } from "../components/video-file-player";

it("keeps an older installed app usable when the native view is absent", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(<VideoFilePlayer uri="file:///cache/report.mp4" name="Report" />),
    );
    expect(host.textContent).toBe("Could not play that clip.");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
