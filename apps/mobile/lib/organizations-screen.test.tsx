import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrganizationsScreen from "../app/(settings)/organizations";

const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  alert: vi.fn(),
  capture: vi.fn(),
  load: vi.fn(),
  store: vi.fn(),
  select: vi.fn(),
  dismiss: vi.fn(),
  replace: vi.fn(),
  owner: "account-one",
  endpoint: 1,
  session: 1,
  space: "a1",
  listeners: new Set<() => void>(),
}));
vi.mock("./api/api-server", () => ({ selectSpace: f.select }));
vi.mock("./api/api", () => ({
  rpc: f.rpc,
  captureApiRequestContext: f.capture,
  currentApiBase: () => "https://fixture.example.test",
  currentApiEndpointGeneration: () => f.endpoint,
  selectedSpaceId: () => f.space,
}));
vi.mock("./api/session", () => ({ currentSessionGeneration: () => f.session }));
vi.mock("./api-request-owner", () => ({
  mobileRequestOwner: () => f.owner,
  subscribeMobileRequestOwner: (fn: () => void) => {
    f.listeners.add(fn);
    return () => f.listeners.delete(fn);
  },
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ dismissAll: f.dismiss, replace: f.replace }),
}));
vi.mock("expo-secure-store", () => ({ getItemAsync: f.load, setItemAsync: f.store }));
vi.mock("./i18n/i18n", () => ({
  t: (value: string) => value,
  useI18n: () => ({ t: (value: string) => value }),
}));
vi.mock("./native/native", () => ({ native: {}, useMobileTokens: () => ({}) }));
vi.mock("../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../components/settings/settings-group", () => ({
  SettingsGroup: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: ({
    title,
    disabled,
    onPress,
  }: {
    title: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {title}
    </button>
  ),
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    View,
    Alert: { alert: f.alert },
    ScrollView: View,
    Text: View,
    ActivityIndicator: () => <i>Loading</i>,
    TextInput: ({
      value,
      onChangeText,
      editable,
    }: {
      value: string;
      onChangeText: (value: string) => void;
      editable?: boolean;
    }) => (
      <input
        value={value}
        disabled={editable === false}
        onChange={(event) => onChangeText(event.target.value)}
      />
    ),
  };
});
const data = {
  activeOrganizationId: "one",
  organizations: [
    {
      id: "one",
      name: "First organization",
      defaultSpaceId: "a1",
      spaceIds: ["a1", "a2"],
      canManage: true,
    },
    {
      id: "two",
      name: "Other organization",
      defaultSpaceId: "b1",
      spaceIds: ["b1", "b2"],
      canManage: true,
    },
  ],
};

let root: Root, host: HTMLDivElement;
async function mount() {
  await act(async () => root.render(<OrganizationsScreen />));
}
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}
async function fill(value: string) {
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  f.owner = "account-one";
  f.endpoint = 1;
  f.session = 1;
  f.space = "a1";
  f.capture.mockImplementation(async (spaceId: string | null = f.space) => ({
    apiBase: "https://fixture.example.test",
    headers: spaceId ? { "x-rakazo-space-id": spaceId } : {},
    sessionGeneration: f.session,
    endpointGeneration: f.endpoint,
  }));
  f.load.mockResolvedValue(null);
  f.store.mockResolvedValue(undefined);
  f.rpc.mockImplementation(async (method: string) =>
    method === "me"
      ? { userId: "user-one" }
      : method === "organizations/list"
        ? data
        : method === "organizations/remove"
          ? { ok: true, activeSpaceId: "b1" }
          : { id: "created" },
  );
  f.select.mockImplementation(async (id: string) => {
    f.space = id;
    return true;
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe("native organization request ownership", () => {
  it("uses the accessible saved Space and a server/account-specific history", async () => {
    f.load.mockResolvedValue(JSON.stringify({ two: "b2" }));
    await mount();
    await click("Other organization");
    expect(f.select).toHaveBeenCalledWith("b2");
    expect(f.replace).toHaveBeenCalledWith("/");
    expect(f.store).toHaveBeenCalledWith(
      expect.stringContaining(".user-one"),
      JSON.stringify({ two: "b2", one: "a1" }),
    );
  });
  it("discards an inaccessible saved destination", async () => {
    f.load.mockResolvedValue(JSON.stringify({ two: "foreign-space" }));
    await mount();
    await click("Other organization");
    expect(f.select).toHaveBeenCalledWith("b1");
  });
  it("keeps the screen and shows an error when storing the selection fails", async () => {
    f.select.mockResolvedValue(false);
    await mount();
    await click("Other organization");
    expect(f.replace).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Something went wrong. Try again.");
  });
  it.each(["session", "endpoint"] as const)(
    "does not navigate after the %s changes during a switch",
    async (boundary) => {
      f.select.mockImplementation(async (id: string) => {
        f.space = id;
        f[boundary]++;
        return true;
      });
      await mount();
      await click("Other organization");
      expect(f.replace).not.toHaveBeenCalled();
    },
  );
  it("does not submit a queued form after request ownership changes", async () => {
    await mount();
    await fill("Queued organization");
    const capture = deferred<object>();
    f.capture.mockReturnValueOnce(capture.promise);
    await click("Create organization");
    await act(async () => {
      f.owner = "account-two";
      for (const notify of f.listeners) notify();
    });
    await act(async () => capture.resolve({ apiBase: "https://fixture.example.test" }));
    expect(f.rpc.mock.calls.filter(([method]) => method === "organizations/create")).toHaveLength(
      0,
    );
  });
  it("clears a committed create before a failed list refresh", async () => {
    await mount();
    await fill("Created once");
    f.rpc.mockImplementation(async (method: string) => {
      if (method === "organizations/list") throw new Error("Refresh unavailable");
      return { id: "created" };
    });
    await click("Create organization");
    expect(host.querySelector("input")?.value).toBe("");
    expect(f.rpc.mock.calls.filter(([method]) => method === "organizations/create")).toHaveLength(
      1,
    );
    expect(host.textContent).toContain("Refresh unavailable");
  });
  it("ignores a previous owner's delayed list", async () => {
    const old = deferred<typeof data>();
    f.rpc.mockImplementationOnce(() => old.promise);
    await mount();
    f.rpc.mockImplementation(async (method: string) =>
      method === "me"
        ? { userId: "user-two" }
        : {
            ...data,
            organizations: [{ ...data.organizations[0], name: "New account organization" }],
          },
    );
    await act(async () => {
      f.owner = "account-two";
      for (const notify of f.listeners) notify();
    });
    await act(async () => old.resolve(data));
    expect(host.textContent).toContain("New account organization");
    expect(host.textContent).not.toContain("Other organization");
  });
});

async function confirmRemoval(index = 0) {
  const buttons = [...host.querySelectorAll("button")].filter(
    (button) => button.textContent === "Delete organization",
  );
  expect(buttons[index]).toBeTruthy();
  await act(async () => buttons[index]!.click());
  const choices = f.alert.mock.calls.at(-1)?.[2] as Array<{ style?: string; onPress?: () => void }>;
  expect(choices?.find((choice) => choice.style === "cancel")).toBeTruthy();
  await act(async () => choices.find((choice) => choice.style === "destructive")!.onPress!());
}
describe("native organization removal", () => {
  it("requires confirmation before deleting and persists the returned fallback", async () => {
    await mount();
    await click("Delete organization");
    expect(f.rpc.mock.calls.filter(([method]) => method === "organizations/remove")).toHaveLength(
      0,
    );
    const choices = f.alert.mock.calls.at(-1)?.[2] as Array<{
      style?: string;
      onPress?: () => void;
    }>;
    await act(async () => choices.find((choice) => choice.style === "destructive")!.onPress!());
    expect(f.rpc).toHaveBeenCalledWith(
      "organizations/remove",
      { organizationId: "one" },
      expect.objectContaining({ skipSpaceAuthRecovery: true, requestContext: expect.any(Object) }),
    );
    expect(f.select).toHaveBeenCalledWith("b1");
    expect(f.replace).toHaveBeenCalledWith("/");
  });
  it("retains a committed fallback across a selection remount and failed persistence", async () => {
    const selection = deferred<boolean>();
    f.select.mockReturnValueOnce(selection.promise);
    await mount();
    await confirmRemoval();
    await act(async () => {
      f.owner = "selection-temporary";
      f.space = "b1";
      for (const notify of f.listeners) notify();
    });
    await act(async () => {
      f.owner = "account-one";
      f.space = "a1";
      for (const notify of f.listeners) notify();
      selection.resolve(false);
    });
    expect(host.textContent).toContain("Continue");
    expect(host.textContent).toContain("Something went wrong. Try again.");
    await click("Continue");
    expect(f.rpc.mock.calls.filter(([method]) => method === "organizations/remove")).toHaveLength(
      1,
    );
    expect(f.select).toHaveBeenCalledTimes(2);
    expect(f.replace).toHaveBeenCalledWith("/");
  });
  it("ignores a deletion result from an older account", async () => {
    const deleting = deferred<object>();
    f.rpc.mockImplementation(async (method: string) =>
      method === "me"
        ? { userId: "user-one" }
        : method === "organizations/list"
          ? data
          : deleting.promise,
    );
    await mount();
    await confirmRemoval();
    await act(async () => {
      f.owner = "account-two";
      f.session++;
      for (const notify of f.listeners) notify();
    });
    await act(async () => deleting.resolve({ ok: true, activeSpaceId: "b1" }));
    expect(f.select).not.toHaveBeenCalled();
    expect(f.replace).not.toHaveBeenCalled();
  });
  it.each(["session", "endpoint"] as const)(
    "does not navigate after the %s changes while persisting a deletion fallback",
    async (boundary) => {
      f.select.mockImplementation(async (id: string) => {
        f.space = id;
        f[boundary]++;
        return true;
      });
      await mount();
      await confirmRemoval();
      expect(f.replace).not.toHaveBeenCalled();
    },
  );
  it("does not repeat an inactive removal after its list refresh fails", async () => {
    await mount();
    f.rpc.mockImplementation(async (method: string) => {
      if (method === "organizations/list") throw new Error("Refresh unavailable");
      return { ok: true, activeSpaceId: "a1" };
    });
    await confirmRemoval(1);
    expect(host.textContent).not.toContain("Other organization");
    expect(host.textContent).toContain("Refresh unavailable");
    expect(f.select).not.toHaveBeenCalled();
    expect(f.rpc.mock.calls.filter(([method]) => method === "organizations/remove")).toHaveLength(
      1,
    );
  });
});

it("does not navigate after the organizations screen closes during fallback persistence", async () => {
  const selection = deferred<boolean>();
  f.select.mockReturnValueOnce(selection.promise);
  await mount();
  await confirmRemoval();
  await act(async () => root.render(<span>Closed</span>));
  await act(async () => {
    f.space = "b1";
    selection.resolve(true);
  });
  expect(f.replace).not.toHaveBeenCalled();
});
