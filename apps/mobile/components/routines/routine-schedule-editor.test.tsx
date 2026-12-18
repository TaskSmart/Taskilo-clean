// @vitest-environment jsdom
import type { CronPreset } from "@rakazo/core";

import { cronFromPreset, defaultCronPreset, localizedClock, presetFromCron } from "@rakazo/core";

import { act, createElement } from "react";

import { createRoot } from "react-dom/client";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  menus: new Map<
    string,
    {
      value: string;
      choices: {
        key: string;
        label: string;
        destructive?: boolean;
      }[];
      onChange: (value: string) => void;
    }
  >(),
}));

vi.mock("../../lib/native/native", () => ({ native: {} }));

vi.mock("react-native", () => ({ TextInput: () => null }));

import { RoutineScheduleEditor } from "./routine-schedule-editor";

let container: HTMLDivElement, root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.menus.clear();
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function render(value: CronPreset, onChange = vi.fn(), onRemove = vi.fn()) {
  await act(async () =>
    root.render(createElement(RoutineScheduleEditor, { value, onChange, onRemove })),
  );
  return { onChange, onRemove };
}

it.each([
  ["Every week", "Every Monday", "0 9 * * 1"],
  ["Every Sunday", "Every Sunday", "0 9 * * 0"],
  ["Every month", "Monthly on the 1st", "0 9 1 * *"],
])("labels the actual fixed date of %s", async (freq, label, cron) => {
  const f = await render(defaultCronPreset());
  const menu = state.menus.get("How often")!;
  expect(menu.choices.find((choice) => choice.key === freq)?.label).toBe(label);
  act(() => menu.onChange(freq));
  expect(cronFromPreset(f.onChange.mock.lastCall![0])).toBe(cron);
});

it("keeps a custom weekday unchanged when opening Advanced", async () => {
  const f = await render(presetFromCron("17 8 * * 2"));
  act(() => state.menus.get("How often")!.onChange("Advanced"));
  expect(f.onChange.mock.lastCall![0].cron).toBe("17 8 * * 2");
});

it("offers a localized custom time while preserving its value", async () => {
  await render({ ...defaultCronPreset(), time: "8:17 AM" });
  expect(state.menus.get("Time of day")!.choices).toContainEqual({
    key: "8:17 AM",
    label: localizedClock("8:17 AM", "de"),
  });
});

it("clamps interval amounts after changing to a narrower cron unit", async () => {
  const f = await render({ ...defaultCronPreset(), freq: "Interval", n: 45, unit: "minutes" });
  act(() => state.menus.get("Unit")!.onChange("hours"));
  expect(f.onChange.mock.lastCall![0]).toMatchObject({ n: 15, unit: "hours" });
});

it("offers a destructive remove action without changing another schedule", async () => {
  const f = await render(defaultCronPreset());
  const menu = state.menus.get("How often")!;
  expect(menu.choices.at(-1)).toMatchObject({ key: "remove", destructive: true });
  act(() => menu.onChange("remove"));
  expect(f.onRemove).toHaveBeenCalledOnce();
  expect(f.onChange).not.toHaveBeenCalled();
});

vi.mock("../../lib/i18n/i18n", () => ({
  useI18n: () => ({ locale: "de", t: (label: string) => label }),
}));
vi.mock("../ui/menu-picker", () => ({
  MenuPicker: (props: { label: string } & Parameters<typeof state.menus.set>[1]) => {
    state.menus.set(props.label, props);
    return null;
  },
}));
vi.mock("../settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: React.ReactNode }) => children,
  SettingsInputRow: () => null,
}));

it.each([
  ["Every week", "Every Monday", "0 9 * * 1"],
  ["Every Sunday", "Every Sunday", "0 9 * * 0"],
  ["Every month", "Monthly on the 1st", "0 9 1 * *"],
] as const)("names the fixed date of %s without changing its preset", (freq, label, cron) => {
  const value: CronPreset = { freq, time: "9:00 AM", n: 1, unit: "days", cron: "" };
  const onChange = vi.fn();
  const editor = RoutineScheduleEditor({ value, onChange, onRemove: vi.fn() });
  const picker = editor.props.children[0];
  expect(picker.props.choices.find((choice: { key: string }) => choice.key === freq)).toEqual({
    key: freq,
    label,
  });
  picker.props.onChange(freq);
  expect(onChange).toHaveBeenCalledWith(value);
  expect(cronFromPreset(onChange.mock.calls[0]?.[0])).toBe(cron);
});
