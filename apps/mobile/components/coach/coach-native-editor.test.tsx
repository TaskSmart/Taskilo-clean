// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeCoachEditor } from "./coach-native-editor";

const { mocks, none } = vi.hoisted(() => ({
  mocks: { options: {} as { title?: string } },
  none: () => null,
}));
vi.mock("expo-router", () => ({
  useFocusEffect: () => undefined,
  useNavigation: () => ({
    setOptions: (next: typeof mocks.options) => Object.assign(mocks.options, next),
  }),
}));
vi.mock("../../lib/native/native", () => ({ useMobileTokens: () => ({}) }));
vi.mock("../../lib/native/native-controls", () => ({ iosAtLeast: () => false }));
vi.mock("../../lib/api/api", () => ({
  rpc: vi.fn(),
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
}));
vi.mock("../../lib/api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../../lib/platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../../lib/appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../native/native-action-button", () => ({ NativeActionButton: none }));
vi.mock("../../lib/coach/workout-draft", () => ({
  keepCoachWorkout: async () => undefined,
  forgetCoachWorkout: async () => undefined,
}));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock("../ui/menu-picker", () => ({ MenuPicker: none }));
vi.mock("./coach-native-activity-fields", () => ({ NativeCoachActivityFields: none }));
vi.mock("./coach-native-fields", () => ({
  CoachDateRow: none,
  CoachField: none,
  CoachIntervals: none,
  CoachNumber: none,
}));
vi.mock("./coach-native-food", () => ({ NativeFoodFields: none, NativeTargetFields: none }));
vi.mock("./coach-native-meal", () => ({ NativeFoodItems: none, NativeMealFields: none }));
vi.mock("./coach-native-recipe-shopping", () => ({ NativeRecipeShopping: none }));
vi.mock("./coach-native-training", () => ({ NativePlanFields: none, NativeWorkoutFields: none }));
vi.mock("./coach-native-wellness", () => ({
  NativeHealthImported: none,
  NativeMeasurementFields: none,
  NativeRecoveryFields: none,
  NativeSleepFields: none,
  NativeWaterFields: none,
}));
vi.mock("./coach-route-preview", () => ({ CoachRoutePreview: none }));
vi.mock("./meals/coach-native-recipe-scale", () => ({ NativeRecipeScale: none }));
vi.mock("./meals/coach-native-template-save", () => ({ NativeTemplateSave: none }));
vi.mock("./running/coach-native-route-save", () => ({ CoachNativeRouteSave: none }));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ScrollView: View,
    Text: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
    Alert: { alert: vi.fn() },
    Keyboard: { dismiss: vi.fn() },
    StyleSheet: { create: (styles: unknown) => styles },
  };
});

const draft = {
  id: "entry-1",
  date: "2026-12-12",
  revision: 0,
  entry: {
    kind: "workout" as const,
    name: "Push day",
    status: "complete" as const,
    sets: [{ exerciseId: "push-up", exerciseName: "Push-up", reps: 10, kg: null, done: true }],
  },
  chatDraft: { messageId: "message-1", draftId: "draft-1" },
};

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.options = {};
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps the review open after the draft is saved underneath, without offering to discard it", () => {
  const render = (review?: "workout") =>
    act(() =>
      root.render(
        <NativeCoachEditor botId="bot-1" draft={draft} review={review} onClose={() => undefined} />,
      ),
    );
  render("workout");
  expect(mocks.options.title).toBe("Review workout");
  expect(container.textContent).toContain("Discard draft");

  render(undefined);
  expect(mocks.options.title).toBe("Review workout");
  expect(container.textContent).not.toContain("Discard draft");
});
