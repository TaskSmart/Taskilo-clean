// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("./native/native", () => ({
  native: { fill: "none" },
  useResolvedAppearance: () => "light",
}));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("@expo/ui/community/menu", () => ({
  MenuView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress(): void;
    disabled: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children: ReactNode;
    onPress(): void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
  TextInput: () => null,
  Alert: { alert: vi.fn() },
}));

import { AskActions } from "../components/cards/AskActions";

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
it.each([
  ["allow", "Allow in this space"],
  ["always", "Always allow this tool"],
])("preserves the localized approval scope for %s", async (id, label) => {
  const answer = vi.fn(async () => {});
  await act(async () =>
    root.render(<AskActions approval actions={[{ id, label }]} onAnswer={answer} />),
  );
  const button = host.querySelector("button")!;
  expect(button.textContent).toBe(label);
  await act(async () => button.click());
  expect(answer).toHaveBeenCalledWith(id);
});
