// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ScanFoodBarcode } from "./scan-food-barcode";

const camera = vi.hoisted(() => ({
  installed: true,
  allowed: false,
  request: vi.fn(),
  alert: vi.fn(),
  scan: undefined as undefined | ((event: { data: string }) => void),
}));
vi.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: (name: string) =>
    name === "ExpoCamera" && camera.installed ? {} : null,
}));
vi.mock("expo-camera", () => ({
  Camera: {
    getCameraPermissionsAsync: async () => ({ granted: camera.allowed, canAskAgain: false }),
    requestCameraPermissionsAsync: camera.request,
  },
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: typeof camera.scan }) => {
    camera.scan = onBarcodeScanned;
    return <div>Preview</div>;
  },
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppActive: () => true }));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({ title, onPress }: { title: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaView: "div" }));
vi.mock("react-native", () => ({
  Alert: { alert: camera.alert },
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  View: "div",
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  camera.scan = undefined;
  camera.installed = true;
});

async function open(allowed: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  camera.allowed = allowed;
  const container = document.createElement("div");
  const root = createRoot(container);
  const onCode = vi.fn();
  await act(async () => root.render(<ScanFoodBarcode onCode={onCode} />));
  await act(async () => container.querySelector("button")!.click());
  await act(flush);
  return { container, onCode, close: () => act(async () => root.unmount()) };
}

it("avoids opening the scanner on builds missing the native camera module", async () => {
  camera.installed = false;
  const { close } = await open(true);
  try {
    expect(camera.alert).toHaveBeenCalledWith("Camera unavailable", expect.any(String));
    expect(camera.scan).toBeUndefined();
  } finally {
    await close();
  }
});

it("leaves manual entry available without asking again after camera refusal", async () => {
  const { onCode, close } = await open(false);
  try {
    await vi.waitFor(() => expect(camera.alert).toHaveBeenCalled());
    expect(camera.request).not.toHaveBeenCalled();
    expect(camera.scan).toBeUndefined();
    expect(onCode).not.toHaveBeenCalled();
  } finally {
    await close();
  }
});

it("uses only the first valid food code across repeated camera frames", async () => {
  const { container, onCode, close } = await open(true);
  try {
    await vi.waitFor(() => expect(camera.scan).toBeDefined());
    const frame = camera.scan!;
    await act(async () => {
      frame({ data: "invalid" });
      frame({ data: "4006381333931" });
      frame({ data: "036000291452" });
    });
    expect(onCode.mock.calls).toEqual([["4006381333931"]]);
    expect(container.textContent).not.toContain("Preview");
  } finally {
    await close();
  }
});
