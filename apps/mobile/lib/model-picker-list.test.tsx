// @vitest-environment jsdom

import type { ChatModelChoice } from "@rakazo/core";
import type { ReactNode, Ref } from "react";
import { act, createElement, useEffect, useImperativeHandle } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPickerList } from "../components/models/model-picker-list";

type Section = { key: string; heading?: string; data: ChatModelChoice[] };
type ListProps = {
  ref: Ref<{
    scrollToLocation: typeof mocks.scrollToLocation;
    getScrollResponder: () => { scrollTo: typeof mocks.scrollTo };
  }>;
  sections: Section[];
  onViewableItemsChanged: (info: {
    viewableItems: { index: number; item: ChatModelChoice }[];
  }) => void;
  onScrollToIndexFailed: (info: { averageItemLength: number; index: number }) => void;
  onScrollBeginDrag: () => void;
  renderItem: (info: { item: ChatModelChoice; index: number; section: Section }) => ReactNode;
  renderSectionHeader: (info: { section: Section }) => ReactNode;
  ListHeaderComponent?: ReactNode;
  ListEmptyComponent: ReactNode;
};
const mocks = vi.hoisted(() => ({
  platform: "ios",
  announce: vi.fn(),
  scrollToLocation: vi.fn(),
  scrollTo: vi.fn(),
  setOptions: vi.fn(),
  listProps: null as ListProps | null,
}));
const navigation = { setOptions: mocks.setOptions };
vi.mock("../components/models/provider-logo", () => ({
  ProviderLogo: () => null,
  ModelIdentityLogo: () => null,
  providerLogoSource: () => undefined,
}));
vi.mock("../components/native/native-symbol", () => ({ NativeSymbol: () => null }));
vi.mock("react-native-svg", () => ({
  default: "svg",
  Svg: "svg",
  Path: "path",
  G: "g",
  Circle: "circle",
  Rect: "rect",
  Ellipse: "ellipse",
  Defs: "defs",
  LinearGradient: "linearGradient",
  RadialGradient: "radialGradient",
  Stop: "stop",
}));
vi.mock("expo-router", () => ({ useNavigation: () => navigation }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("./layout/floating-header", () => ({ useFloatingHeaderInset: () => 0 }));
vi.mock("./native/native", () => ({ native: {}, useThemedStyles: (fn: () => unknown) => fn() }));
vi.mock("./i18n/i18n", () => {
  const t = (s: string) => s;
  return { useI18n: () => ({ t }) };
});
vi.mock("../components/ui/row-accessories", () => ({
  Checkmark: () => createElement("i", { "data-selected": true }),
}));
vi.mock("../components/ui/text-only-mark", () => ({
  TextOnlyMark: () => createElement("i", { "data-text-only": true }),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsLabel: ({ children }: { children: string }) => createElement("h2", {}, children),
  SettingsRow: ({
    title,
    detail,
    value,
    onPress,
    accessibilityLabel,
    accessibilityHint,
    accessibilityState,
    trailing,
  }: {
    title: string;
    detail?: string;
    value?: string;
    onPress: () => void;
    accessibilityLabel: string;
    accessibilityHint?: string;
    accessibilityState: { selected: boolean };
    trailing?: ReactNode;
  }) =>
    createElement(
      "button",
      {
        type: "button",
        onClick: onPress,
        "aria-label": accessibilityLabel,
        "aria-description": accessibilityHint,
        "aria-pressed": accessibilityState.selected,
      },
      title,
      detail,
      value,
      trailing,
    ),
}));
vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.platform;
    },
  },
  AccessibilityInfo: { announceForAccessibility: mocks.announce },
  ActivityIndicator: () => createElement("i", { "data-loading": true }),
  StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390 }),
  View: ({ children }: { children?: ReactNode }) => createElement("div", {}, children),
  Text: ({ children }: { children?: ReactNode }) => createElement("span", {}, children),
  TextInput: ({
    value,
    onChangeText,
    accessibilityLabel,
  }: {
    value: string;
    onChangeText: (s: string) => void;
    accessibilityLabel: string;
  }) =>
    createElement("input", {
      value,
      "aria-label": accessibilityLabel,
      onChange: (event: { target: { value: string } }) => onChangeText(event.target.value),
    }),
  SectionList: ({ ref, ...props }: ListProps) => {
    useImperativeHandle(
      ref,
      () => ({
        scrollToLocation: mocks.scrollToLocation,
        getScrollResponder: () => ({ scrollTo: mocks.scrollTo }),
      }),
      [],
    );
    mocks.listProps = props as ListProps;
    useEffect(() => {
      props.onViewableItemsChanged({
        viewableItems: props.sections
          .flatMap((section) => section.data.map((item, index) => ({ index, item })))
          .slice(0, 4),
      });
    }, [props.sections, props.onViewableItemsChanged]);
    return createElement(
      "section",
      {},
      props.ListHeaderComponent,
      props.sections.length
        ? props.sections.map((section) =>
            createElement(
              "section",
              { key: section.key },
              props.renderSectionHeader({ section }),
              section.data.map((item, index) =>
                createElement("div", { key: item.key }, props.renderItem({ item, index, section })),
              ),
            ),
          )
        : props.ListEmptyComponent,
    );
  },
}));
const choices = Array.from({ length: 20 }, (_, index) => ({
  key: `model-${index}`,
  label: `Model ${index}`,
  provider: "compatible",
  images: index !== 19,
}));
function search(query: string) {
  const options = mocks.setOptions.mock.lastCall?.[0] as {
    headerSearchBarOptions: { onChangeText: (event: { nativeEvent: { text: string } }) => void };
  };
  act(() => options.headerSearchBarOptions.onChangeText({ nativeEvent: { text: query } }));
}
describe("native searchable model list", () => {
  let root: Root;
  let container: HTMLDivElement;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.platform = "ios";
    mocks.listProps = null;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("uses native iOS search, returns the exact choice and marks selection/image limits", () => {
    const onSelect = vi.fn();
    act(() =>
      root.render(<ModelPickerList choices={choices} selectedKey="model-19" onSelect={onSelect} />),
    );
    expect(container.querySelector("input")).toBeNull();
    search("Model 19");
    expect(container.querySelectorAll("button")).toHaveLength(1);
    const row = container.querySelector("button")!;
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(row.getAttribute("aria-description")).toBe("Can't read images");
    act(() => row.click());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(choices[19]!));
  });
  it("announces empty search results once and restores rows when cleared", () => {
    act(() =>
      root.render(<ModelPickerList choices={choices} selectedKey="" onSelect={() => undefined} />),
    );
    search("missing");
    expect(container.textContent).toContain("No matching models");
    expect(mocks.announce).toHaveBeenCalledExactlyOnceWith("No matching models");
    search("");
    expect(container.querySelectorAll("button")).toHaveLength(20);
  });
  it("uses an inline search field on Android", () => {
    mocks.platform = "android";
    act(() =>
      root.render(<ModelPickerList choices={choices} selectedKey="" onSelect={() => undefined} />),
    );
    expect(container.querySelector('input[aria-label="Search"]')).not.toBeNull();
    expect(mocks.setOptions).not.toHaveBeenCalled();
  });
  it("reveals an asynchronously loaded saved selection, retries once and cancels on interaction", () => {
    vi.useFakeTimers();
    act(() =>
      root.render(
        <ModelPickerList choices={null} selectedKey="model-19" onSelect={() => undefined} />,
      ),
    );
    expect(mocks.scrollToLocation).not.toHaveBeenCalled();
    act(() =>
      root.render(
        <ModelPickerList choices={choices} selectedKey="model-19" onSelect={() => undefined} />,
      ),
    );
    expect(mocks.scrollToLocation).toHaveBeenCalledExactlyOnceWith({
      sectionIndex: 0,
      itemIndex: 19,
      viewPosition: 0.5,
      animated: false,
    });
    act(() => mocks.listProps!.onScrollToIndexFailed({ averageItemLength: 50, index: 19 }));
    expect(mocks.scrollTo).toHaveBeenCalledExactlyOnceWith({ y: 950, animated: false });
    act(() => mocks.listProps!.onScrollBeginDrag());
    act(() => vi.advanceTimersByTime(100));
    expect(mocks.scrollToLocation).toHaveBeenCalledTimes(1);
  });
  it("shows load errors rather than an indefinite spinner", () => {
    act(() =>
      root.render(
        <ModelPickerList
          choices={null}
          selectedKey=""
          error="Could not load models"
          onSelect={() => undefined}
        />,
      ),
    );
    expect(container.textContent).toContain("Could not load models");
    expect(container.querySelector("[data-loading]")).toBeNull();
  });
});
