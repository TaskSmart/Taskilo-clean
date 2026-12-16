import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TimezoneSettings } from "./TimezoneSettings";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Button: ({ variant: _v, ...props }: ComponentProps<"button"> & { variant?: string }) => (
    <button {...props} />
  ),
  Label: (props: ComponentProps<"label">) => (
    <label {...props} htmlFor={props.htmlFor}>
      {props.children}
    </label>
  ),
  OptionSelect: ({
    options,
    onValueChange,
    ...props
  }: ComponentProps<"select"> & {
    options: { value: string; label: string }[];
    onValueChange: (value: string) => void;
  }) => (
    <select {...props} onChange={(event) => onValueChange(event.currentTarget.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
function render(child: ReactNode) {
  root.render(<QueryClientProvider client={new QueryClient()}>{child}</QueryClientProvider>);
}
async function choose(zone: string) {
  await act(async () => {
    const select = host.querySelector("select")!;
    select.value = zone;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("saves an explicit timezone and offers the device zone", async () => {
  const save = vi.fn(async () => undefined);
  await act(async () => render(<TimezoneSettings timezone="Pacific/Auckland" onChange={save} />));
  expect(host.querySelector("label")?.textContent).toBe("Timezone");
  expect(host.textContent).toContain("Use device timezone");
  await choose("Europe/Berlin");
  expect(save).toHaveBeenCalledExactlyOnceWith("Europe/Berlin");
});
it("keeps the committed selection and displays a failed save", async () => {
  await act(async () =>
    render(
      <TimezoneSettings
        timezone="UTC"
        onChange={async () => {
          throw new Error("offline");
        }}
      />,
    ),
  );
  await choose("Europe/Berlin");
  expect(host.querySelector("select")?.value).toBe("UTC");
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Couldn't update your timezone");
});
it("blocks another change while saving", async () => {
  let release!: () => void;
  const save = vi.fn(() => {
    const pendingResult = deferred<void>();
    release = pendingResult.resolve;
    return pendingResult.promise;
  });
  await act(async () => render(<TimezoneSettings timezone="UTC" onChange={save} />));
  await choose("Europe/Berlin");
  expect(host.querySelector("select")?.disabled).toBe(true);
  await choose("Asia/Tokyo");
  expect(save).toHaveBeenCalledTimes(1);
  await act(async () => release());
  expect(host.querySelector("select")?.disabled).toBe(false);
});
