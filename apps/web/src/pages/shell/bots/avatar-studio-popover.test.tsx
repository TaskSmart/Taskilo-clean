// @vitest-environment jsdom

import type { BotAvatarSet } from "@rakazo/contracts";
import { DEFAULT_BOT_AVATAR_COLOR } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { AvatarStudioPopover } from "./avatar-studio-popover";

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(value: string, avatarSet?: BotAvatarSet) => void>();

function Harness({
  value: initial,
  avatarSet: initialSet,
}: {
  value: string;
  avatarSet?: BotAvatarSet;
}) {
  const [value, setValue] = useState(initial);
  const [avatarSet, setAvatarSet] = useState(initialSet);
  return (
    <AvatarStudioPopover
      value={value}
      identity="sample-bot"
      avatarSet={avatarSet}
      onChange={(next, nextSet) => {
        changed(next, nextSet);
        setValue(next);
        if (nextSet !== undefined) setAvatarSet(nextSet);
      }}
    />
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  changed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
function button(name: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === name || node.textContent === name,
  );
  if (!found) throw new Error(`Missing button ${name}`);
  return found;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function render(value: string, avatarSet?: BotAvatarSet, key = "initial") {
  await act(async () => root.render(<Harness key={key} value={value} avatarSet={avatarSet} />));
}

describe("selectable bot icon sets", () => {
  it("keeps the accessory and personality when switching depth and color", async () => {
    await render("#328F52::taskilo_echo-flat-none-friendly", "rakazo");
    await click("Customize bot avatar");
    await click("Headphones");
    await click("Playful");
    await click("3D");
    await click("Cobalt Blue");
    expect(changed).toHaveBeenLastCalledWith(
      "#2A92FE::taskilo_echo-3d-headphones-playful",
      undefined,
    );
    expect(button("Headphones").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a saved legacy avatar until the user chooses a current style", async () => {
    await render("#FF781C::taskilo_comet", "rakazo");
    await click("Customize bot avatar");
    expect(document.querySelector('[data-taskilo-type="comet"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="avatar-studio"]')?.textContent).not.toContain(
      "Classic",
    );
    expect(changed).not.toHaveBeenCalled();
    await click("Flat");
    expect(changed).toHaveBeenLastCalledWith("#FF781C::taskilo_echo-flat-none-friendly", undefined);
  });

  it("opens with Original robots, saves a Taskilo switch, and restores the saved set on reload", async () => {
    await render("#10B981");
    await click("Customize bot avatar");
    expect(button("Original").getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector(".rakazo-logo-avatar")).not.toBeNull();
    expect(changed).not.toHaveBeenCalled();
    await click("Taskilo");
    expect(changed).toHaveBeenLastCalledWith("#10B981::taskilo_echo-flat-none-friendly", "rakazo");
    expect(document.querySelector('[data-taskilo-type="echo-flat-none-friendly"]')).not.toBeNull();
    await render("#10B981::taskilo_echo-flat-none-friendly", "rakazo", "reload");
    await click("Customize bot avatar");
    expect(button("Taskilo").getAttribute("aria-selected")).toBe("true");
    await click("Original");
    expect(changed).toHaveBeenLastCalledWith("#10B981", "organic");
    expect(document.querySelector(".rakazo-logo-avatar")).not.toBeNull();
    expect(button("Shape 12")).toBeDefined();
  });

  it("leaves a photo intact until the user explicitly selects another set", async () => {
    const photo = "data:image/png;base64,abc";
    await render(photo);
    expect(document.querySelector(`img[src="${photo}"]`)).not.toBeNull();
    await click("Customize bot avatar");
    expect(changed).not.toHaveBeenCalled();
    expect(document.querySelector(`img[src="${photo}"]`)).not.toBeNull();
    await click("Taskilo");
    expect(changed).toHaveBeenLastCalledWith(
      `${DEFAULT_BOT_AVATAR_COLOR}::taskilo_echo-flat-none-friendly`,
      "rakazo",
    );
    expect(document.querySelector(`img[src="${photo}"]`)).toBeNull();
  });

  it("keeps explicit original shapes and their chosen set while changing colour", async () => {
    await render("#8B5CF6::shape_2", "organic");
    await click("Customize bot avatar");
    expect(changed).not.toHaveBeenCalled();
    await click("Color #00C972");
    expect(changed).toHaveBeenLastCalledWith("#00C972::shape_2", undefined);
    expect(button("Original").getAttribute("aria-selected")).toBe("true");
    await click("Taskilo");
    expect(changed).toHaveBeenLastCalledWith("#00C972::taskilo_echo-flat-none-friendly", "rakazo");
  });
});
