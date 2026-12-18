import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TimezoneSettings } from "../components/timezone-settings";
import type { MobileMe } from "./api/api";
import { rpc } from "./api/api";

const state = vi.hoisted(() => ({
  generation: 1,
  base: "https://one.example.test",
  headers: Promise.resolve({ authorization: "fixture" }),
}));
vi.mock("./api/session", () => ({ currentSessionGeneration: () => state.generation }));
vi.mock("./api/api", () => ({
  currentApiBase: () => state.base,
  selectedSpaceId: () => null,
  beginMobileAuthentication: () => {
    const generation = state.generation,
      base = state.base;
    return {
      requireCurrent() {
        if (generation !== state.generation || base !== state.base) throw new Error("stale");
      },
    };
  },
  captureApiRequestContext: async () => ({
    apiBase: state.base,
    headers: await state.headers,
    sessionGeneration: state.generation,
  }),
  rpc: vi.fn(),
}));
vi.mock("./i18n/i18n", () => ({ useI18n: () => ({ t: (text: string) => text }) }));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, footer }: { children: ReactNode; footer?: string }) => (
    <div>
      {children}
      {footer ? <p role="alert">{footer}</p> : null}
    </div>
  ),
  SettingsRow: ({
    title,
    onPress,
    disabled,
  }: {
    title: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock("../components/ui/menu-picker", () => ({
  MenuPicker: ({
    value,
    choices,
    onChange,
    label,
  }: {
    value: string;
    label: string;
    choices: { key: string; label: string }[];
    onChange: (key: string) => void;
  }) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      {choices.map((choice) => (
        <option key={choice.key} value={choice.key}>
          {choice.label}
        </option>
      ))}
    </select>
  ),
}));
let root: ReturnType<typeof createRoot>, host: HTMLDivElement;
const me = (timezone: string | null | undefined = "UTC") =>
  ({ userId: "user-1", timezone }) as MobileMe;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  state.generation = 1;
  state.base = "https://one.example.test";
  state.headers = Promise.resolve({ authorization: "fixture" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
async function choose(zone: string) {
  await act(async () => {
    const select = host.querySelector("select")!;
    select.value = zone;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
it("adopts an unset account zone with pinned request credentials", async () => {
  const changed = vi.fn();
  vi.mocked(rpc).mockResolvedValue(me("Europe/Berlin"));
  await act(async () => root.render(<TimezoneSettings me={me(null)} onChange={changed} />));
  expect(rpc).toHaveBeenCalledWith(
    "preferences/adoptTimezone",
    expect.objectContaining({ timezone: expect.any(String) }),
    {
      requestContext: {
        apiBase: state.base,
        headers: { authorization: "fixture" },
        sessionGeneration: 1,
      },
    },
  );
  expect(changed).toHaveBeenCalledWith(me("Europe/Berlin"));
});
it("hides on servers without timezone support", async () => {
  await act(async () =>
    root.render(<TimezoneSettings me={{ userId: "user-1" } as MobileMe} onChange={vi.fn()} />),
  );
  expect(host.querySelector("select")).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});
it("does not apply a delayed response after the session changes", async () => {
  let resolve!: (value: MobileMe) => void;
  vi.mocked(rpc).mockImplementation(() => {
    const pendingResult = deferred<MobileMe>();
    resolve = pendingResult.resolve;
    return pendingResult.promise;
  });
  const changed = vi.fn();
  await act(async () => root.render(<TimezoneSettings me={me()} onChange={changed} />));
  await choose("Europe/Berlin");
  state.generation++;
  await act(async () => resolve(me("Europe/Berlin")));
  expect(changed).not.toHaveBeenCalled();
});
it("does not send a save if the server changes while credentials load", async () => {
  let resolve!: (value: { authorization: string }) => void;
  const pendingResult = deferred<{ authorization: string }>();
  resolve = pendingResult.resolve;
  state.headers = pendingResult.promise;
  await act(async () => root.render(<TimezoneSettings me={me()} onChange={vi.fn()} />));
  await choose("Europe/Berlin");
  state.base = "https://two.example.test";
  await act(async () => resolve({ authorization: "fixture" }));
  expect(rpc).not.toHaveBeenCalled();
});
it("does not apply a delayed adoption after leaving the account screen", async () => {
  let resolve!: (value: MobileMe) => void;
  vi.mocked(rpc).mockImplementation(() => {
    const pendingResult = deferred<MobileMe>();
    resolve = pendingResult.resolve;
    return pendingResult.promise;
  });
  const changed = vi.fn();
  await act(async () => root.render(<TimezoneSettings me={me(null)} onChange={changed} />));
  await act(async () => root.render(null));
  await act(async () => resolve(me("Europe/Berlin")));
  expect(changed).not.toHaveBeenCalled();
});
