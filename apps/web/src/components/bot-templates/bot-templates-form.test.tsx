// @vitest-environment jsdom
import type { Bot } from "@rakazo/contracts";
import { BOT_TEMPLATES } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), space: "one" }));
vi.mock("../../lib/query/rpc", () => ({
  rpcForSpace: () => ({ bots: { createFromTemplate: mocks.create } }),
  selectedSpaceId: () => mocks.space,
  rpc: {
    bots: {
      templates: (...args: unknown[]) => mocks.list(...args),
      createFromTemplate: (...args: unknown[]) => mocks.create(...args),
    },
  },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button {...props} />
  ),
}));

import { BotTemplatesForm } from "./bot-templates-form";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot> | null;
const template = BOT_TEMPLATES[0]!;
const listing = () => BOT_TEMPLATES.map((item) => ({ ...item, botId: null }));
beforeEach(() => {
  mocks.space = "one";
  mocks.list.mockReset().mockResolvedValue(listing());
  mocks.create.mockReset();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host.remove();
});
async function preview(onCreated = vi.fn()) {
  await act(async () =>
    root!.render(
      <QueryClientProvider client={new QueryClient()}>
        <BotTemplatesForm onClose={() => undefined} onCreated={onCreated} />
      </QueryClientProvider>,
    ),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>(`[data-testid="template-${template.id}"]`)!.click(),
  );
  return onCreated;
}
const createButton = () =>
  Array.from(host.querySelectorAll("button")).find(
    (button) => button.textContent === "Create bot",
  )!;

describe("reviewed bot templates", () => {
  it("shows reviewed content and creates only after an explicit action", async () => {
    const onCreated = await preview();
    expect(host.textContent).toContain(template.sample);
    expect(host.textContent).toContain(template.instructions);
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.create.mockResolvedValue({ bot: { id: "made" } as Bot, created: true });
    await act(async () => createButton().click());
    expect(mocks.create).toHaveBeenCalledWith(
      { templateId: template.id, version: template.version, name: template.name },
      { context: { spaceId: "one" } },
    );
    expect(onCreated).toHaveBeenCalledWith({ id: "made" });
  });

  it("ignores a late create response after a Space change", async () => {
    let finish!: (value: { bot: Bot }) => void;
    const finishGate = deferred<{ bot: Bot }>();
    finish = finishGate.resolve;
    mocks.create.mockReturnValue(finishGate.promise);
    const onCreated = await preview();
    await act(async () => createButton().click());
    mocks.space = "two";
    await act(async () => finish({ bot: { id: "old" } as Bot }));
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("ignores a late response after the account's form is removed", async () => {
    let finish!: (value: { bot: Bot }) => void;
    const finishGate = deferred<{ bot: Bot }>();
    finish = finishGate.resolve;
    mocks.create.mockReturnValue(finishGate.promise);
    const onCreated = await preview();
    await act(async () => createButton().click());
    await act(async () => {
      root!.unmount();
      root = null;
    });
    await act(async () => finish({ bot: { id: "old" } as Bot }));
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("refreshes changed content and requires another review action", async () => {
    const onCreated = await preview();
    mocks.list.mockResolvedValue(listing().map((item) => ({ ...item, version: item.version + 1 })));
    mocks.create.mockRejectedValue({ data: { reason: "template_changed" } });
    await act(async () => createButton().click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Review it again");
    expect(onCreated).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    mocks.create.mockResolvedValue({ bot: { id: "new" } as Bot, created: true });
    await act(async () => createButton().click());
    expect(mocks.create.mock.calls[1]?.[0]).toMatchObject({ version: template.version + 1 });
  });
});
