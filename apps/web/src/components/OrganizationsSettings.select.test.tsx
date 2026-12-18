// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const f = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../lib/query/rpc", () => ({
  selectedSpaceId: () => "a1",
  selectSpace: vi.fn(),
  rpc: { organizations: { list: f.list } },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: translate }),
  Trans: ({ children }: { children?: ReactNode }) => children,
}));
function translate(parts: TemplateStringsArray, ...values: unknown[]) {
  return parts.reduce((text, part, index) => text + part + (values[index] ?? ""), "");
}
vi.mock("../lib/query/user-error", () => ({
  errorText: (_reason: unknown, fallback: string) => fallback,
}));
vi.mock("../pages/shell/dialogs", () => ({ DeleteItemDialog: () => null }));

import { OrganizationsSettings } from "./OrganizationsSettings";

const activeId = "organization-internal-123";
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  f.list.mockResolvedValue({
    activeOrganizationId: activeId,
    organizations: [
      {
        id: activeId,
        name: "First organization",
        defaultSpaceId: "a1",
        spaceIds: ["a1"],
        canManage: false,
      },
      {
        id: "organization-internal-456",
        name: "Other organization",
        defaultSpaceId: "b1",
        spaceIds: ["b1"],
        canManage: false,
      },
    ],
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("organization selector with the actual Base UI select", () => {
  it.each([false, true])(
    "shows the organization name before opening the popup (compact: %s)",
    async (compact) => {
      await act(async () =>
        root.render(
          <QueryClientProvider client={new QueryClient()}>
            <OrganizationsSettings compact={compact} />
          </QueryClientProvider>,
        ),
      );
      const trigger = host.querySelector('[aria-label="Switch organization"]');
      expect(trigger).not.toBeNull();
      expect(trigger?.textContent).toContain("First organization");
      expect(trigger?.textContent).not.toContain(activeId);
      expect(document.querySelector('[role="option"]')).toBeNull();
    },
  );
});
