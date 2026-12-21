// @vitest-environment jsdom
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SkillDraftReview from "../../app/skill-draft";
import { queryClient } from "../../lib/query/query";

const mocks = vi.hoisted(() => ({
  options: {} as { headerRight?: () => ReactNode },
  back: vi.fn(),
  rpc: vi.fn(),
  alert: vi.fn(),
  preventRemove: { active: false, onRemove: null as null | ((event: unknown) => void) },
}));
vi.mock("../../lib/layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../../lib/native/native-controls", () => ({ iosAtLeast: () => false }));
vi.mock("../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({ primary: "#000", destructive: "#f00" }),
}));
vi.mock("../../lib/native/native", () => ({
  native: {},
  useThemedStyles: (create: () => unknown) => create(),
}));
vi.mock("../../lib/api/api", () => ({
  rpc: mocks.rpc,
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
  currentApiEndpointGeneration: () => 1,
  currentSpaceSelectionGeneration: () => 1,
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-rakazo-space-id": "space-1" },
  }),
}));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ skillId: "skill-1" }),
  useRouter: () => ({ back: mocks.back }),
  useNavigation: () => ({
    setOptions: (next: typeof mocks.options) => Object.assign(mocks.options, next),
  }),
  usePreventRemove: (active: boolean, onRemove: (event: unknown) => void) => {
    mocks.preventRemove.active = active;
    mocks.preventRemove.onRemove = onRemove;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SettingsInputRow: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (text: string) => void;
    accessibilityLabel?: string;
  }) => (
    <textarea
      aria-label={accessibilityLabel}
      value={value}
      onChange={(event) => onChangeText(event.target.value)}
    />
  ),
}));
vi.mock("../native/native-action-button", () => ({
  NativeActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ScrollView: View,
    Text: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    ActivityIndicator: () => <span role="status" />,
    Alert: { alert: mocks.alert },
    StyleSheet: { create: (styles: unknown) => styles },
  };
});

const draft = {
  id: "skill-1",
  botId: "bot-1",
  name: "",
  goal: "Send the Friday stock summary",
  status: "draft",
  playbook: {
    whenToUse: "Fridays",
    inputs: [],
    steps: ["Open the report"],
    howToCheck: "",
    whatToReturn: "",
    approvalBoundaries: "",
    failureHandling: "",
  },
};

notifyManager.setScheduler((callback) => callback());

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  mocks.options = {};
  mocks.preventRemove.active = false;
  mocks.preventRemove.onRemove = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function open() {
  mocks.rpc.mockImplementation(async (proc: string, body: Record<string, unknown>) => {
    if (proc === "skills/get") return draft;
    if (proc === "skills/updateDraft") return { ...draft, name: body.name };
    if (proc === "skills/save") return { ...draft, name: body.name, status: "saved" };
    throw new Error(`Unexpected ${proc}`);
  });
  await act(async () => root.render(<SkillDraftReview />));
  await act(async () => undefined);
  const name = container.querySelector<HTMLTextAreaElement>('[aria-label="Name"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      name,
      "Friday stock summary",
    );
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("saves the reviewed draft, then lifts the guard before leaving", async () => {
  await open();
  const holder = document.createElement("div");
  const header = createRoot(holder);
  act(() => header.render(mocks.options.headerRight?.()));
  await act(async () => holder.querySelector("button")!.click());
  act(() => header.unmount());

  expect(mocks.rpc).toHaveBeenCalledWith(
    "skills/save",
    { skillId: "skill-1", name: "Friday stock summary" },
    expect.anything(),
  );
  expect(mocks.preventRemove.active).toBe(false);
  expect(mocks.back).toHaveBeenCalledOnce();
});

it("asks before leaving an edited draft, and discarding writes nothing", async () => {
  await open();
  const repeat = vi.fn();
  act(() => mocks.preventRemove.onRemove?.({ data: { action: { type: "GO_BACK" } }, repeat }));
  const [title, , buttons] = mocks.alert.mock.calls.at(-1) as [
    string,
    undefined,
    { text: string; onPress?: () => void }[],
  ];
  expect(title).toBe("Discard changes?");
  act(() => buttons.find((button) => button.text === "Discard")?.onPress?.());
  expect(repeat).toHaveBeenCalledOnce();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
