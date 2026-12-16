import { readFileSync } from "node:fs";

import { dirname, resolve } from "node:path";

import { fileURLToPath } from "node:url";

import { expect, it, vi } from "vitest";

import { HEADER_CONTROL_SIZE } from "../../../lib/native/native-controls";

import { createThreadHeaderStyles } from "./thread-header-styles";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: 26 },
  StyleSheet: { create: <T>(styles: T) => styles, hairlineWidth: 1 },
}));

vi.mock("../../../lib/appearance/appearance", () => ({
  mobileTokens: () => ({
    background: "background",
    border: "border",
    card: "card",
    foreground: "foreground",
  }),
}));

it("sizes the chat title like the header buttons beside it", () => {
  const { titleCapsule } = createThreadHeaderStyles();
  expect(titleCapsule.minHeight).toBe(HEADER_CONTROL_SIZE);
  expect(titleCapsule).not.toHaveProperty("paddingVertical");
});

it("opens bot actions in the profile menu without overlaying a native action sheet on the chat", () => {
  const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const source = (path: string) => readFileSync(resolve(mobileRoot, path), "utf8");
  const profile = source("app/bot-profile.tsx");
  const menu = source("components/bots/bot-profile-menu.tsx");
  for (const screen of [
    source("app/thread.tsx"),
    source("components/thread/thread-screen.tsx"),
    source("components/thread/header/chat-header-title.tsx"),
    profile,
    menu,
  ]) {
    expect(screen).not.toContain("ActionSheetIOS");
  }
  expect(profile).toContain("botProfileMenuOptions(actions,");
  expect(menu).toContain('type: "menu"');
  expect(menu).toContain("<MenuView");
});

it("pads the chat title 14 at its start and 10 at its end, mirrored for right-to-left", () => {
  const { titleCapsule } = createThreadHeaderStyles();
  expect(titleCapsule).toMatchObject({ paddingStart: 14, paddingEnd: 10 });
  for (const side of ["paddingHorizontal", "paddingLeft", "paddingRight"]) {
    expect(titleCapsule).not.toHaveProperty(side);
  }
});

it("uses a borderless fallback title fill and leaves the header buttons clear", () => {
  const styles = createThreadHeaderStyles();
  expect(styles.titleCapsuleFill).not.toHaveProperty("borderWidth");
});

it("lets a long chat name give way to the avatars beside it", () => {
  const { title } = createThreadHeaderStyles();
  expect(title.flexShrink).toBe(1);
});

it("sets the chat title in medium 17 on a 22 line, in the text colour", () => {
  const { title } = createThreadHeaderStyles();
  expect(title).toMatchObject({
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "500",
    color: "foreground",
  });
});
