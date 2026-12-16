// @vitest-environment jsdom
import type { ConnectionCatalogItem, PluginMarketplaceEntry } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { ComponentProps, ReactNode } from "react";
import { act, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(),
  t: (parts: TemplateStringsArray) => parts.join(""),
  session: { data: { user: { id: "user-a" }, session: { id: "session-a" } }, isPending: false },
}));
vi.mock("../../lib/auth/auth", () => ({ authClient: { useSession: () => mocks.session } }));
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  rpc: { marketplace: { catalog: mocks.catalog } },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: mocks.t }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./PluginMarketplacePanel", () => ({
  PluginMarketplacePanel: ({
    initialSelection,
    skillsOnly,
    onBack,
  }: {
    initialSelection?: { name: string };
    skillsOnly?: boolean;
    onBack?: () => void;
  }) => (
    <div data-testid="preview">
      {initialSelection?.name}
      <span>{skillsOnly ? "Skills only" : "Connector"}</span>
      <button type="button" onClick={onBack}>
        Back
      </button>
    </div>
  ),
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _v,
    size: _s,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  Input: (props: ComponentProps<"input">) => <input {...props} />,
  OptionSelect: ({
    options,
    value,
    onValueChange,
  }: {
    options: { value: string; label: string }[];
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  ),
  Spinner: () => <span>Loading</span>,
}));

import { selectSpace } from "../../lib/query/rpc";
import { UnifiedIntegrationCatalog } from "./UnifiedIntegrationCatalog";

const app: ConnectionCatalogItem = {
  connectorId: "managed",
  slug: "fixture_app",
  name: "Fixture App",
  logo: null,
  connected: false,
  noAuth: false,
};
const plugin = (
  name: string,
  extra: Partial<PluginMarketplaceEntry> = {},
): PluginMarketplaceEntry => ({
  id: name,
  name,
  displayName: name,
  description: "",
  keywords: [],
  category: null,
  logo: null,
  homepage: null,
  domains: [],
  registry: "fixture",
  source: `https://github.com/example/${name}`,
  installedSource: `https://github.com/example/${name}`,
  hasConnector: true,
  skillCount: 0,
  ...extra,
});
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.session = {
    data: { user: { id: "user-a" }, session: { id: "session-a" } },
    isPending: false,
  };
  mocks.catalog.mockReset().mockResolvedValue({
    entries: [
      plugin("fixture-app", { skillCount: 2, category: "productivity" }),
      plugin("remote-tools"),
      plugin("writing-guide", { hasConnector: false, skillCount: 1 }),
    ],
    unavailableRegistries: [],
  });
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
async function render(props: Partial<ComponentProps<typeof UnifiedIntegrationCatalog>> = {}) {
  await act(async () =>
    root.render(
      <StrictMode>
        <UnifiedIntegrationCatalog
          apps={[app]}
          loading={false}
          failed={false}
          detail={null}
          renderDetail={(item) => <h2>{item.name}</h2>}
          renderTile={(item) => (
            <button type="button" key={`${item.connectorId}:${item.slug}`}>
              {item.name}
            </button>
          )}
          {...props}
        />
      </StrictMode>,
    ),
  );
}
function button(text: string) {
  const node = [...container.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!node) throw new Error(`Missing ${text}: ${container.textContent}`);
  return node;
}
it("lists one managed brand, standalone connectors and no pure skill packs", async () => {
  await render();
  expect(container.textContent).toContain(app.name);
  expect(container.textContent).toContain("remote-tools");
  expect(container.textContent).not.toContain("fixture-app");
  expect(container.textContent).not.toContain("writing-guide");
});
it("opens standalone connector previews and returns to the same browse state", async () => {
  await render();
  await act(async () => button("remote-tools").click());
  expect(container.querySelector('[data-testid="preview"]')?.textContent).toContain("Connector");
  await act(async () => button("Back").click());
  expect(container.querySelector("input")).not.toBeNull();
});
it("offers the matching plugin's skills on a managed app detail", async () => {
  await render({ detail: app });
  await act(async () => button("View skills").click());
  expect(container.querySelector('[data-testid="preview"]')?.textContent).toContain("Skills only");
});
it("does not claim no matches while either catalog is unavailable", async () => {
  mocks.catalog.mockResolvedValue({ entries: [], unavailableRegistries: ["fixture"] });
  await render({ apps: [] });
  expect(container.textContent).toContain("Some plugin catalogs");
  expect(container.textContent).not.toContain("No apps match");
  mocks.catalog.mockResolvedValue({ entries: [], unavailableRegistries: [] });
  await act(async () => button("Retry").click());
  expect(container.textContent).toContain("No apps match");
});
it("discards a late catalog response after a Space round-trip", async () => {
  let resolve!: (value: unknown) => void;
  const resolveGate = deferred<unknown>();
  resolve = resolveGate.resolve;
  mocks.catalog.mockReturnValueOnce(resolveGate.promise);
  await render();
  const signal = mocks.catalog.mock.calls[0]![1].signal;
  await act(async () => {
    selectSpace("space-b");
    selectSpace("space-a");
  });
  expect(signal.aborted).toBe(true);
  await act(async () => resolve({ entries: [plugin("stale-entry")], unavailableRegistries: [] }));
  expect(container.textContent).not.toContain("stale-entry");
});
it("discards a late catalog response after the account changes", async () => {
  let resolve!: (value: unknown) => void;
  const resolveGate = deferred<unknown>();
  resolve = resolveGate.resolve;
  mocks.catalog.mockReturnValueOnce(resolveGate.promise);
  await render();
  mocks.session = { data: { user: { id: "b" }, session: { id: "b" } }, isPending: false };
  await render();
  await act(async () =>
    resolve({ entries: [plugin("old-account-entry")], unavailableRegistries: [] }),
  );
  expect(container.textContent).not.toContain("old-account-entry");
});
