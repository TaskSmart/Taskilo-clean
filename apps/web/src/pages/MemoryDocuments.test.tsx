// @vitest-environment jsdom

import { ORPCError } from "@orpc/client";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  space: "space-1",
  list: vi.fn(),
  budget: vi.fn(),
  update: vi.fn(),
  writeSpace: vi.fn(),
}));
vi.mock("../lib/query/rpc", () => ({
  selectedSpaceId: () => state.space,
  currentSpaceSelectionGeneration: () => 0,
  subscribeSpaceSelection: () => () => {},
  rpcForSpace: (spaceId: string) => ({
    memory: {
      ...state,
      update: (payload: unknown) => {
        state.writeSpace(spaceId);
        return state.update(payload);
      },
    },
    agentSkills: { list: async () => [] },
  }),
  createSpaceRpc: () => ({ agentSkills: { list: async () => [] } }),
  rpc: { memory: state, agentSkills: { list: async () => [] } },
}));
vi.mock("../lib/auth/auth", () => ({
  authClient: {
    useSession: () => ({
      isPending: false,
      data: { user: { id: "fixture-user" }, session: { id: "fixture-session" } },
    }),
  },
}));
vi.mock("../lib/pages/artifact-open", () => ({ downloadArtifactBytes: vi.fn() }));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: translate }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
function translate(parts: TemplateStringsArray, ...values: unknown[]) {
  return parts.reduce((s, p, i) => s + p + (values[i] ?? ""), "");
}
vi.mock("@rakazo/ui-web", () => {
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Button: ({ variant: _variant, ...props }: ComponentProps<"button"> & { variant?: string }) => (
      <button {...props} />
    ),
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    Skeleton: Container,
    Tabs: Container,
    TabsList: Container,
    TabsTrigger: Container,
    TabsContent: Container,
    Badge: Container,
  };
});

import { KnowledgeSection } from "./space/KnowledgeSection";

const note = {
  id: "note",
  path: "MEMORY.md",
  scope: "bot",
  botId: "bot-1",
  content: "before",
  revision: 2,
  updatedAt: "2026-11-13T00:00:00Z",
};
let client: QueryClient;
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  state.space = "space-1";
  state.list.mockResolvedValue([note]);
  state.budget.mockResolvedValue({
    limitBytes: 32768,
    usedBytes: 32000,
    documents: [{ totalBytes: 40000, includedBytes: 31000 }],
    omitted: [],
  });
  state.update.mockResolvedValue({ ...note, content: "after", revision: 3 });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  container.remove();
  vi.unstubAllGlobals();
});
async function mount() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <KnowledgeSection botId="bot-1" onSkillsChange={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}
async function press(text: string) {
  const b = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  expect(b).toBeTruthy();
  await act(async () => b?.click());
  await act(flush);
}
async function edit() {
  await press("MEMORY.md");
  const area = container.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      area,
      "after",
    );
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
it("reports omitted bytes, pins Space and saves the editor revision", async () => {
  await mount();
  expect(container.textContent).toContain("About 9 KB");
  await edit();
  await press("Save");
  expect(state.update).toHaveBeenCalledWith({
    documentId: "note",
    content: "after",
    expectedRevision: 2,
  });
  expect(state.writeSpace).toHaveBeenCalledWith("space-1");
});
it("keeps the draft on conflict and refreshes the revision for reopening", async () => {
  await mount();
  await edit();
  state.update.mockRejectedValueOnce(new ORPCError("CONFLICT"));
  state.list.mockResolvedValue([{ ...note, content: "concurrent", revision: 4 }]);
  await press("Save");
  expect(container.querySelector("textarea")?.value).toBe("after");
  expect(container.textContent).toContain("Document changed");
  await press("Cancel");
  await press("MEMORY.md");
  expect(container.querySelector("textarea")?.value).toBe("concurrent");
});
it("does not submit an old editor to a newly selected Space", async () => {
  await mount();
  await edit();
  state.space = "space-2";
  await press("Save");
  expect(state.update).not.toHaveBeenCalled();
});
it("keeps notes usable when an older server lacks coverage", async () => {
  state.budget.mockRejectedValue(new ORPCError("NOT_FOUND"));
  await mount();
  expect(container.textContent).toContain("MEMORY.md");
  expect(container.querySelector('[data-testid="memory-budget-note"]')).toBeNull();
});
