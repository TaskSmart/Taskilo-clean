// @vitest-environment jsdom

import type { BotAvatarSet } from "@rakazo/contracts";
import { superbotAvatarSource, TASKILO_BOT_GREEN, taskiloBotOutline } from "@rakazo/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot as createReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateBotDialogInput } from "./create-bot-dialog";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

import { CreateBotDialog } from "./create-bot-dialog";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(
  onCreate: (input: CreateBotDialogInput) => Promise<void>,
  avatarSet: BotAvatarSet = "organic",
) {
  await act(async () => {
    root.render(
      <CreateBotDialog avatarSet={avatarSet} onCancel={() => undefined} onCreate={onCreate} />,
    );
  });
}

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.getAttribute("aria-label") === name || element.textContent === name,
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

async function typeName(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Name your Bot"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

describe("CreateBotDialog", () => {
  it("creates only once the name is not blank", async () => {
    const onCreate = vi.fn(async () => undefined);
    await render(onCreate);
    expect(button("Create").disabled).toBe(true);
    await typeName("   ");
    expect(button("Create").disabled).toBe(true);
    await typeName("  Scout  ");
    expect(button("Create").disabled).toBe(false);
  });

  it("starts on the account's set and leaves an untouched choice to the server", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate);
    expect(button("Original").getAttribute("aria-selected")).toBe("true");
    const preview = document.querySelector(".rakazo-logo-avatar image")?.getAttribute("href");
    await typeName("Scout");
    await click(button("Create"));
    const input = onCreate.mock.lastCall![0];
    expect(input).toEqual({
      name: "Scout",
      id: expect.stringMatching(/^c[a-z0-9]{24}$/),
      color: input.color,
    });
    expect(preview).toBe(superbotAvatarSource(input.color, input.id));
  });

  it("keeps a customized Taskilo avatar when comparing families before creation", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate);
    for (const choice of ["Taskilo", "3D", "Headphones", "Playful", "Original", "Taskilo"]) {
      await click(button(choice));
    }
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      chosenAvatarSet: "rakazo",
      color: `${TASKILO_BOT_GREEN}::taskilo_echo-3d-headphones-playful`,
    });
  });

  it("sends the Taskilo preview id and avatar without an organic family", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate, "rakazo");
    await typeName("Scout");
    await click(button("Create"));
    const input = onCreate.mock.lastCall![0];
    const preview = document
      .querySelector(".taskilo-avatar-reply-body svg > path")
      ?.getAttribute("d");
    expect(input).toMatchObject({ name: "Scout" });
    expect(input).not.toHaveProperty("avatarFamily");
    expect(input.id).toMatch(/^c[a-z0-9]{24}$/);
    expect(input.color).toBe(`${TASKILO_BOT_GREEN}::taskilo_echo-flat-none-friendly`);
    expect(preview).toBe(taskiloBotOutline("echo-flat-none-friendly"));
  });

  it("preserves a chosen Taskilo type and color through a failed create and retry", async () => {
    const onCreate = vi
      .fn(async (_input: CreateBotDialogInput) => undefined)
      .mockRejectedValueOnce(new Error("Try again"));
    await render(onCreate, "rakazo");
    expect(document.querySelectorAll('button[aria-label^="Type "]')).toHaveLength(0);
    await click(button("Crown"));
    await click(button("Forge Orange"));
    expect(button("Crown").getAttribute("aria-pressed")).toBe("true");
    const preview = document.querySelector('[data-taskilo-type="echo-flat-crown-friendly"]');
    expect(preview?.getAttribute("data-color")).toBe("#FF781C");
    expect(preview?.getAttribute("data-activity")).toBe("writing");
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      color: "#FF781C::taskilo_echo-flat-crown-friendly",
    });
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      color: "#FF781C::taskilo_echo-flat-crown-friendly",
    });
  });

  it("keeps the Original heart when changing color and creating the bot", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate);
    await click(button("Shape 12"));
    await click(button("Color #00C972"));
    const preview = document.querySelector(".rakazo-logo-avatar image")?.getAttribute("href");
    await typeName("Scout");
    await click(button("Create"));
    const input = onCreate.mock.lastCall![0];
    expect(input.color).toBe("#00C972::shape_11");
    expect(preview).toBe(superbotAvatarSource("#00C972", input.id, 11));
  });

  it("shows the error and stays open when creating fails", async () => {
    await render(async () => {
      throw new Error("Bot limit reached");
    });
    await typeName("Scout");
    await click(button("Create"));
    expect(document.querySelector('[data-testid="create-bot-error"]')?.textContent).toBe(
      "Bot limit reached",
    );
    expect(document.querySelector('[data-testid="create-bot-dialog"]')).not.toBeNull();
  });
});

it("retains the default Taskilo type and preview identity through rerenders and a retry", async () => {
  const onCreate = vi
    .fn(async (_input: CreateBotDialogInput) => undefined)
    .mockRejectedValueOnce(new Error("Try again"));
  await render(onCreate, "rakazo");
  const type = document.querySelector(".rakazo-logo-avatar")?.getAttribute("data-taskilo-type");
  await typeName("First name");
  await render(onCreate, "rakazo");
  expect(document.querySelector(".rakazo-logo-avatar")?.getAttribute("data-taskilo-type")).toBe(
    type,
  );
  await click(button("Create"));
  const first = onCreate.mock.lastCall![0];
  await typeName("Retry name");
  await click(button("Create"));
  const second = onCreate.mock.lastCall![0];
  expect(first.id).toMatch(/^c[a-z0-9]{24}$/);
  expect(second.id).toBe(first.id);
  expect(second.color).toBe(first.color);
  expect(second.color).toBe(`${TASKILO_BOT_GREEN}::taskilo_${type}`);
});

/** Saves need a query client; each root gets its own. */
function createRoot(container: Element) {
  const root = createReactRoot(container);
  const queryClient = new QueryClient();
  return {
    render: (node: ReactNode) =>
      root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>),
    unmount: () => root.unmount(),
  };
}
