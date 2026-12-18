import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  list: vi.fn(),
  review: vi.fn(),
  t: (parts: TemplateStringsArray) => parts.join(""),
  session: { data: { user: { id: "a" }, session: { id: "s" } }, isPending: false },
}));
vi.mock("../lib/auth/auth", () => ({ authClient: { useSession: () => mocks.session } }));
vi.mock("../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../lib/query/rpc")>()),
  rpc: { me: mocks.me, marketplace: { submissions: mocks.list, review: mocks.review } },
  createSpaceRpc: () => ({
    me: mocks.me,
    marketplace: { submissions: mocks.list, review: mocks.review },
  }),
  rpcForSpace: () => ({
    me: mocks.me,
    marketplace: { submissions: mocks.list, review: mocks.review },
  }),
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: mocks.t }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../components/WindowChrome", () => ({ WindowChrome: () => null }));
vi.mock("@rakazo/ui-web", () => ({
  OptionSelect: ({
    options,
    value,
    onValueChange,
    ...props
  }: {
    options: { value: string; label: ReactNode }[];
    value: string;
    onValueChange: (value: string) => void;
    id?: string;
  }) => (
    <select {...props} value={value} onChange={(event) => onValueChange(event.target.value)}>
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  ),

  Button: ({
    variant: _v,
    size: _s,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  Spinner: () => <span>Loading</span>,
  NativeSelect: (props: ComponentProps<"select">) => <select {...props} />,
  Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

import { selectSpace } from "../lib/query/rpc";
import { PluginSubmissionsPanel } from "./PluginSubmissions";

const row = {
  id: "submission-a",
  revision: 7,
  name: "Fixture plugin",
  email: "author@example.test",
  source: "https://github.com/example/plugin",
  description: "<script>literal private description</script>",
  testing: "Private testing",
  status: "pending",
  createdAt: "2026-11-15T00:00:00Z",
  website: null,
  logo: null,
  claim: null,
  reason: null,
  reviewedAt: null,
};
let container: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.me.mockReset().mockResolvedValue({ isDeploymentOwner: true });
  mocks.list.mockReset().mockResolvedValue([row]);
  mocks.review.mockReset().mockResolvedValue(undefined);
  mocks.session = { data: { user: { id: "a" }, session: { id: "s" } }, isPending: false };
  selectSpace("space-a");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter>
            <PluginSubmissionsPanel />
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
}
function button(label: string) {
  const node = [...container.querySelectorAll("button")].find((node) => node.textContent === label);
  if (!node) throw new Error(`Missing ${label}: ${container.textContent}`);
  return node;
}
async function click(label: string) {
  await act(async () => button(label).click());
}
it("loads owner-only private rows as literal text and approves the loaded revision", async () => {
  await render();
  expect(container.textContent).toContain(row.description);
  expect(container.querySelector("script")).toBeNull();
  await click("Approve");
  expect(mocks.review).toHaveBeenCalledWith(
    { id: row.id, revision: 7, decision: "approve" },
    expect.objectContaining({ context: { spaceId: "space-a" } }),
  );
});
it("does not fetch private submissions for non-owners", async () => {
  mocks.me.mockResolvedValue({ isDeploymentOwner: false });
  await render();
  expect(mocks.list).not.toHaveBeenCalled();
});
it("retries an authority failure before requesting private rows", async () => {
  mocks.me.mockRejectedValue(new Error("Unavailable"));
  await render();
  expect(mocks.list).not.toHaveBeenCalled();
  mocks.me.mockResolvedValue({ isDeploymentOwner: true });
  await click("Reload");
  expect(container.textContent).toContain(row.name);
});
it("ignores an older filter response", async () => {
  const first = deferred<unknown[]>();
  mocks.list.mockReturnValueOnce(first.promise).mockResolvedValue([]);
  await render();
  await act(async () => {
    const select = container.querySelector("select")!;
    select.value = "approved";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => first.resolve([row]));
  expect(container.textContent).not.toContain(row.name);
  expect(mocks.list).toHaveBeenLastCalledWith({ status: "approved" }, expect.anything());
});
it("requires Reload when an accepted decision cannot refresh, preventing a repeat decision", async () => {
  await render();
  mocks.list.mockRejectedValueOnce(new Error("Refresh unavailable"));
  await click("Approve");
  expect(container.textContent).not.toContain(row.name);
  expect(mocks.review).toHaveBeenCalledTimes(1);
  await click("Reload");
  expect(button("Approve").disabled).toBe(false);
});
it("aborts and discards private results across a Space round-trip", async () => {
  const late = deferred<unknown[]>();
  mocks.list.mockReturnValueOnce(late.promise);
  await render();
  const signal = mocks.list.mock.calls[0]![1].signal;
  await act(async () => {
    selectSpace("space-b");
    selectSpace("space-a");
  });
  expect(signal.aborted).toBe(true);
  await act(async () => late.resolve([{ ...row, name: "Stale secret" }]));
  expect(container.textContent).not.toContain("Stale secret");
});
it("discards results after a session changes", async () => {
  const late = deferred<unknown[]>();
  mocks.list.mockReturnValueOnce(late.promise);
  await render();
  mocks.session = { data: { user: { id: "b" }, session: { id: "s2" } }, isPending: false };
  await render();
  await act(async () => late.resolve([{ ...row, name: "Previous account secret" }]));
  expect(container.textContent).not.toContain("Previous account secret");
});
