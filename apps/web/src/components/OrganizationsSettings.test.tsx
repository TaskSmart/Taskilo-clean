import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ space: "a1", list: vi.fn(), remove: vi.fn(), select: vi.fn() }));
vi.mock("../lib/query/rpc", () => ({
  rpcForSpace: () => ({ organizations: { list: f.list, remove: f.remove } }),
  selectedSpaceId: () => f.space,
  selectSpace: f.select,
  rpc: { organizations: { list: f.list, remove: f.remove } },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: translate }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));
function translate(parts: TemplateStringsArray, ...values: unknown[]) {
  return parts.reduce((text, part, index) => text + part + (values[index] ?? ""), "");
}
vi.mock("../lib/query/user-error", () => ({
  errorText: (reason: unknown, fallback: string) =>
    reason instanceof Error ? reason.message : fallback,
}));
vi.mock("@rakazo/ui-web", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({
      variant: _variant,
      size: _size,
      ...props
    }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Select: Container,
    SelectContent: Container,
    SelectItem: Container,
    SelectTrigger: Container,
    SelectValue: Container,
  };
});
vi.mock("../pages/shell/dialogs", () => ({
  DeleteItemDialog: ({
    onConfirm,
    onCancel,
  }: {
    onConfirm: () => Promise<void>;
    onCancel: () => void;
  }) => (
    <div>
      <button type="button" onClick={() => void onConfirm()}>
        Confirm removal
      </button>
      <button type="button" onClick={onCancel}>
        Cancel removal
      </button>
    </div>
  ),
}));

import { OrganizationsSettings } from "./OrganizationsSettings";

const data = {
  activeOrganizationId: "one",
  organizations: [
    {
      id: "one",
      name: "First organization",
      defaultSpaceId: "a1",
      spaceIds: ["a1"],
      canManage: true,
    },
    {
      id: "two",
      name: "Other organization",
      defaultSpaceId: "b1",
      spaceIds: ["b1"],
      canManage: true,
    },
  ],
};
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  f.space = "a1";
  f.list.mockResolvedValue(data);
  f.remove.mockResolvedValue({ ok: true, activeSpaceId: "b1" });
  f.select.mockReturnValue(false);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function mount() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <OrganizationsSettings />
      </QueryClientProvider>,
    ),
  );
}
async function click(label: string, index = 0) {
  const button = [...host.querySelectorAll("button")].filter((item) => item.textContent === label)[
    index
  ];
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}
describe("web organization removal", () => {
  it("requires confirmation and retries only navigation after a committed deletion", async () => {
    await mount();
    await click("Delete organization");
    expect(f.remove).not.toHaveBeenCalled();
    await click("Confirm removal");
    expect(f.remove).toHaveBeenCalledWith(
      { organizationId: "one" },
      { context: { spaceId: "a1" } },
    );
    expect(host.textContent).toContain("Continue");
    expect(host.textContent).toContain("Something went wrong. Try again.");
    await click("Continue");
    expect(f.remove).toHaveBeenCalledTimes(1);
    expect(f.select).toHaveBeenCalledTimes(2);
  });
  it("discards a late deletion result after the Space changes", async () => {
    let resolve!: (value: unknown) => void;
    const resolveGate = deferred<unknown>();
    resolve = resolveGate.resolve;
    f.remove.mockReturnValue(resolveGate.promise);
    await mount();
    await click("Delete organization");
    await click("Confirm removal");
    f.space = "different";
    await act(async () => resolve({ ok: true, activeSpaceId: "b1" }));
    expect(f.select).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Continue");
  });
  it("removes an inactive row before refreshing and never repeats its committed action", async () => {
    await mount();
    f.remove.mockResolvedValue({ ok: true, activeSpaceId: "a1" });
    f.list.mockRejectedValueOnce(new Error("Refresh unavailable"));
    await click("Delete organization", 1);
    await click("Confirm removal");
    expect(host.textContent).not.toContain("Other organization");
    expect(host.textContent).toContain("Refresh unavailable");
    expect(f.remove).toHaveBeenCalledTimes(1);
    expect(f.select).not.toHaveBeenCalled();
  });
});
