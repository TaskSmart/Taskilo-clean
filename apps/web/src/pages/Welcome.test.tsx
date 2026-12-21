// @vitest-environment jsdom
import { TASKILO_MARK_URL } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WelcomePage } from "./Welcome";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../components/WindowChrome", () => ({ WindowChrome: () => null }));
vi.mock("../lib/auth/auth-capabilities", () => ({
  fetchAuthCapabilities: async () => ({ registrationOpen: true }),
}));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/welcome"]}>
        <Routes>
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/sign-up" element={<p>Create account</p>} />
          <Route path="/sign-in" element={<p>Account sign-in</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("groups the Taskilo mark and name above the description", () => {
  const heading = host.querySelector("h1");
  expect(heading?.textContent?.trim()).toBe("Taskilo");
  expect(heading?.querySelector("img")?.getAttribute("src")).toBe(TASKILO_MARK_URL);
  expect(heading?.nextElementSibling?.textContent).toBe(
    "Give a bot a task and follow its progress.",
  );
});

it.each([
  ["/sign-up", "Create account"],
  ["/sign-in", "Account sign-in"],
])("opens the existing account flow at %s", async (path, destination) => {
  const link = host.querySelector<HTMLAnchorElement>(`a[href="${path}"]`);
  expect(link).not.toBeNull();
  await act(async () => link?.click());
  expect(host.textContent).toBe(destination);
});
