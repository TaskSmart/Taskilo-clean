import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom

import { encodeLoginSecret } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const botSecrets = vi.hoisted(() => ({
  list: vi.fn(),
  put: vi.fn(),
  remove: vi.fn(),
}));

const vault = vi.hoisted(() => ({ list: vi.fn(), put: vi.fn(), remove: vi.fn() }));
vi.mock("../../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "fixture" } } }) },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: { botSecrets, vault },
  selectedSpaceId: () => "space-1",
  rpcForSpace: () => ({ botSecrets, vault }),
  createSpaceRpc: () => ({ botSecrets, vault }),
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
  Input: (props: ComponentProps<"input">) => <input {...props} />,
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
  NativeSelect: (props: ComponentProps<"select">) => <select {...props} />,
  NativeSelectOption: (props: ComponentProps<"option">) => <option {...props} />,
}));

import { BotCredentialsSection } from "./bot-credentials";

const FAKE_VALUE = "fake-value-SENTINEL-1";
const stamp = "2026-09-01T00:00:00.000Z";
const rows = [
  { name: "api", origin: "https://api.example.com", auth: { type: "bearer" } },
  {
    name: "custom",
    origin: "https://svc.example.com",
    auth: { type: "header", name: "X-Api-Key" },
  },
  {
    name: "router",
    origin: "http://192.168.1.20:8080",
    auth: { type: "basic", username: "admin" },
  },
  { name: "portal", origin: "https://portal.example.com", auth: { type: "login" } },
].map((row) => ({ ...row, createdAt: stamp, updatedAt: stamp }));

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function render() {
  await act(async () => {
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <BotCredentialsSection botId="bot-1" />
      </QueryClientProvider>,
    );
  });
  await flush();
}

function byTestId<T extends HTMLElement>(testId: string): T {
  const found = container.querySelector<T>(`[data-testid="${testId}"]`);
  if (!found) throw new Error(`Missing element: ${testId}`);
  return found;
}

async function type(testId: string, value: string) {
  const element = byTestId<HTMLInputElement | HTMLSelectElement>(testId);
  const prototype =
    element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }),
    );
  });
}

async function click(testId: string) {
  await act(async () => {
    byTestId<HTMLButtonElement>(testId).click();
  });
  await flush();
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  botSecrets.list.mockReset().mockResolvedValue(rows);
  botSecrets.put.mockReset();
  botSecrets.remove.mockReset().mockResolvedValue({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("BotCredentialsSection", () => {
  it("lists credential metadata and no values", async () => {
    await render();
    expect(botSecrets.list).toHaveBeenCalledWith({ botId: "bot-1" });
    const text = container.textContent ?? "";
    expect(container.querySelectorAll('[data-testid="bot-credential-row"]')).toHaveLength(4);
    for (const expected of [
      "API key · api.example.com",
      "Bearer token",
      'Header "X-Api-Key"',
      "API key · 192.168.1.20:8080",
      "Basic auth (admin)",
      "Website login",
    ]) {
      expect(text).toContain(expected);
    }
    expect(container.querySelectorAll("input")).toHaveLength(0);
  });

  it("shows an empty state", async () => {
    botSecrets.list.mockResolvedValue([]);
    await render();
    expect(byTestId("bot-credentials-empty").textContent).toContain("No credentials saved");
  });

  it("adds a header credential and clears the value, then refetches", async () => {
    const savedHeader = rows[1];
    if (!savedHeader) throw new Error("missing header fixture");

    const resolvePutGate = deferred<typeof savedHeader>();
    const resolvePut = resolvePutGate.resolve;
    botSecrets.put.mockReturnValue(resolvePutGate.promise);
    await render();
    await click("credential-add");
    await type("credential-name", "custom");
    await type("credential-origin", "https://svc.example.com");
    await type("credential-auth-type", "header");
    await type("credential-header-name", "X-Api-Key");
    await type("credential-value", FAKE_VALUE);
    expect(byTestId<HTMLInputElement>("credential-value").type).toBe("password");
    expect(byTestId<HTMLInputElement>("credential-value").autocomplete).toBe("new-password");
    await click("credential-add-save");
    expect(byTestId<HTMLInputElement>("credential-value").value).toBe("");
    expect(container.innerHTML).not.toContain(FAKE_VALUE);

    await act(async () => {
      resolvePut(savedHeader);
    });
    await flush();

    expect(botSecrets.put).toHaveBeenCalledWith({
      botId: "bot-1",
      destination: {
        name: "custom",
        origin: "https://svc.example.com",
        auth: { type: "header", name: "X-Api-Key" },
      },
      value: FAKE_VALUE,
    });
    expect(botSecrets.list).toHaveBeenCalledTimes(2);
    expect(container.innerHTML).not.toContain(FAKE_VALUE);
  });

  it("clears the value and shows the server error when saving fails", async () => {
    botSecrets.put.mockRejectedValue(
      new Error("Invalid credential destination — origin: Expected an HTTPS origin"),
    );
    await render();
    await click("credential-add");
    await type("credential-name", "router2");
    await type("credential-origin", "http://192.168.1.21");
    await type("credential-value", FAKE_VALUE);
    await click("credential-add-save");

    expect(botSecrets.put).toHaveBeenCalledTimes(1);
    expect(byTestId<HTMLInputElement>("credential-value").value).toBe("");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Invalid credential destination",
    );
    expect(container.innerHTML).not.toContain(FAKE_VALUE);
  });

  it("encodes a website login with encodeLoginSecret", async () => {
    botSecrets.put.mockResolvedValue(rows[3]);
    await render();
    await click("credential-add");
    await type("credential-name", "portal2");
    await type("credential-origin", "https://portal.example.com");
    await type("credential-auth-type", "login");
    await type("credential-username", " jamie ");
    await type("credential-value", FAKE_VALUE);
    await click("credential-add-save");

    expect(botSecrets.put).toHaveBeenCalledWith({
      botId: "bot-1",
      destination: {
        name: "portal2",
        origin: "https://portal.example.com",
        auth: { type: "login" },
      },
      value: encodeLoginSecret({
        fields: [
          { label: "Username", value: "jamie", hidden: false },
          { label: "Password", value: FAKE_VALUE, hidden: true },
        ],
      }),
    });
  });

  it("replaces a value on the same destination", async () => {
    botSecrets.put.mockResolvedValue(rows[2]);
    await render();
    await click("credential-replace-router");
    await type("credential-replace-value", FAKE_VALUE);
    await click("credential-replace-save");

    expect(botSecrets.put).toHaveBeenCalledWith({
      botId: "bot-1",
      destination: {
        name: "router",
        origin: "http://192.168.1.20:8080",
        auth: { type: "basic", username: "admin" },
      },
      value: FAKE_VALUE,
    });
    expect(container.innerHTML).not.toContain(FAKE_VALUE);
  });

  it("shows an unreadable saved row with remove but no replace", async () => {
    botSecrets.list.mockResolvedValue([
      {
        name: "Legacy Name",
        origin: "https://legacy.example.com",
        auth: null,
        createdAt: stamp,
        updatedAt: stamp,
      },
    ]);
    await render();
    const row = byTestId("bot-credential-row");
    expect(row.textContent).toContain("These saved settings can't be read.");
    expect(container.querySelector('[data-testid="credential-replace-Legacy Name"]')).toBeNull();
    await click("credential-remove-Legacy Name");
    expect(container.textContent).toContain("Remove Legacy Name?");
    await click("credential-remove-confirm-Legacy Name");
    expect(botSecrets.remove).toHaveBeenCalledWith({ botId: "bot-1", name: "Legacy Name" });
    expect(botSecrets.list).toHaveBeenCalledTimes(2);
  });

  it("hides replace and shows the unreadable row when a readable auth has an invalid name", async () => {
    botSecrets.list.mockResolvedValue([
      {
        name: "Legacy Name",
        origin: "https://legacy.example.com",
        auth: { type: "bearer" },
        createdAt: stamp,
        updatedAt: stamp,
      },
    ]);
    await render();
    const row = byTestId("bot-credential-row");
    expect(row.textContent).toContain("These saved settings can't be read.");
    expect(container.querySelector('[data-testid="credential-replace-Legacy Name"]')).toBeNull();
    await click("credential-remove-Legacy Name");
    expect(container.textContent).toContain("Remove Legacy Name?");
    await click("credential-remove-confirm-Legacy Name");
    expect(botSecrets.remove).toHaveBeenCalledWith({ botId: "bot-1", name: "Legacy Name" });
    expect(botSecrets.list).toHaveBeenCalledTimes(2);
  });

  it("keeps the add form open when save succeeds but list reload fails", async () => {
    botSecrets.put.mockResolvedValue(rows[0]);
    botSecrets.list.mockResolvedValueOnce(rows).mockRejectedValueOnce(new Error("list failed"));
    await render();
    await click("credential-add");
    await type("credential-name", "api2");
    await type("credential-origin", "https://api.example.com");
    await type("credential-value", FAKE_VALUE);
    await click("credential-add-save");

    expect(botSecrets.put).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="credential-add-form"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Could not load credentials.",
    );
    expect(container.innerHTML).not.toContain(FAKE_VALUE);
  });

  it("clears a typed replace value when opening remove on another row", async () => {
    await render();
    await click("credential-replace-api");
    await type("credential-replace-value", FAKE_VALUE);
    expect(byTestId<HTMLInputElement>("credential-replace-value").value).toBe(FAKE_VALUE);
    await click("credential-remove-custom");
    expect(container.querySelector('[data-testid="credential-replace-value"]')).toBeNull();
    expect(container.textContent).toContain("Remove custom?");
    // Protected value must not linger in any live input.
    const leaked = Array.from(container.querySelectorAll("input, textarea")).some((input) =>
      (input as HTMLInputElement).value.includes(FAKE_VALUE),
    );
    expect(leaked).toBe(false);
  });

  it("removes only after an explicit confirm", async () => {
    await render();
    await click("credential-remove-api");
    expect(botSecrets.remove).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Remove api?");
    await click("credential-remove-confirm-api");
    expect(botSecrets.remove).toHaveBeenCalledWith({ botId: "bot-1", name: "api" });
    expect(botSecrets.list).toHaveBeenCalledTimes(2);
  });
});

describe("BotCredentialsSection command variables", () => {
  const commandRow = {
    name: "netbird-setup-key",
    origin: "",
    auth: { type: "command" },
    createdAt: stamp,
    updatedAt: stamp,
  };

  it("adds a command variable with no origin and shows its derived name", async () => {
    botSecrets.put.mockResolvedValue(commandRow);
    await render();
    await click("credential-add");
    await type("credential-origin", "https://leftover.example.com");
    await type("credential-auth-type", "command");
    expect(container.querySelector('[data-testid="credential-origin"]')).toBeNull();
    await type("credential-name", "netbird-setup-key");
    expect(byTestId("credential-command-variable").textContent).toContain("$NETBIRD_SETUP_KEY");
    await type("credential-value", FAKE_VALUE);
    expect(byTestId<HTMLButtonElement>("credential-add-save").disabled).toBe(false);
    await click("credential-add-save");

    expect(botSecrets.put).toHaveBeenCalledWith({
      botId: "bot-1",
      destination: { name: "netbird-setup-key", auth: { type: "command" } },
      value: FAKE_VALUE,
    });
    expect(botSecrets.put.mock.calls[0]![0].destination).not.toHaveProperty("origin");
    expect(container.innerHTML).not.toContain(FAKE_VALUE);
  });

  it("shows the blocklist error and cannot save a reserved name", async () => {
    await render();
    await click("credential-add");
    await type("credential-auth-type", "command");
    await type("credential-name", "ld_preload");
    await type("credential-value", FAKE_VALUE);
    expect(byTestId("credential-command-variable-error").textContent).toContain(
      "$LD_PRELOAD is reserved",
    );
    expect(container.querySelector('[data-testid="credential-command-variable"]')).toBeNull();
    expect(byTestId<HTMLButtonElement>("credential-add-save").disabled).toBe(true);
    await act(async () => {
      byTestId<HTMLFormElement>("credential-add-form").requestSubmit();
    });
    await flush();
    expect(botSecrets.put).not.toHaveBeenCalled();
  });

  it("lists a command variable with its variable name and replaces its value", async () => {
    botSecrets.list.mockResolvedValue([commandRow]);
    botSecrets.put.mockResolvedValue(commandRow);
    await render();
    const row = byTestId("bot-credential-row");
    expect(row.textContent).toContain("Command variable");
    expect(row.querySelector("code")?.textContent).toBe("$NETBIRD_SETUP_KEY");
    await click("credential-replace-netbird-setup-key");
    await type("credential-replace-value", FAKE_VALUE);
    await click("credential-replace-save");
    expect(botSecrets.put).toHaveBeenCalledWith({
      botId: "bot-1",
      destination: { name: "netbird-setup-key", auth: { type: "command" } },
      value: FAKE_VALUE,
    });
  });
});

describe("shared Vault editor", () => {
  async function mountVault() {
    await act(async () =>
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <BotCredentialsSection vaultScope="account" vaultSpaceId="space-1" />
        </QueryClientProvider>,
      ),
    );
    await flush();
  }
  async function input(label: string, value: string) {
    const field =
      container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ??
      [...container.querySelectorAll<HTMLInputElement>("input")].find(
        (node) => node.labels?.[0]?.textContent === label,
      );
    if (!field) throw new Error(`Missing ${label}`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  it("saves a structured card without a hand-written handle and clears its protected fields", async () => {
    vault.list.mockResolvedValue([]);
    vault.put.mockReset().mockResolvedValue({});
    await mountVault();
    await click("credential-add");
    await input("Title", "Travel");
    await type("credential-auth-type", "card");
    await input("Card number", "4242 4242 4242 4242");
    await input("Expiry", "08/30");
    await input("Security code", "123");
    expect(container.querySelector<HTMLInputElement>('input[type="password"]')).not.toBeNull();
    await click("credential-add-save");
    expect(vault.put).toHaveBeenCalledWith(
      {
        scope: "account",
        destination: { name: undefined, auth: { type: "card" } },
        title: "Travel",
        note: "",
        value: JSON.stringify({
          number: "4242424242424242",
          expMonth: 8,
          expYear: 2030,
          cvc: "123",
        }),
      },
      { context: { spaceId: "space-1" } },
    );
    expect(container.querySelector('[data-testid="credential-add-form"]')).toBeNull();
    expect(container.innerHTML).not.toContain("4242 4242 4242 4242");
  });
  it("edits labels without asking for or sending a protected value", async () => {
    vault.list.mockResolvedValue([
      {
        name: "work",
        origin: "",
        auth: { type: "card" },
        title: "Work",
        note: "Business",
        preview: { card: { brand: "Visa", last4: "4242", expMonth: 8, expYear: 2030 } },
        createdAt: stamp,
        updatedAt: stamp,
      },
    ]);
    vault.put.mockReset().mockResolvedValue({});
    await mountVault();
    expect(container.textContent).toContain("Expires 08/30");
    expect(container.textContent).not.toContain("4242");
    const button = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "Edit details",
    )!;
    await act(async () => button.click());
    await input("Title", "Travel");
    await input("Note", "Personal");
    expect(container.querySelector('input[type="password"]')).toBeNull();
    await click("credential-replace-save");
    expect(vault.put).toHaveBeenCalledWith(
      {
        scope: "account",
        destination: { name: "work", origin: "", auth: { type: "card" } },
        title: "Travel",
        note: "Personal",
      },
      { context: { spaceId: "space-1" } },
    );
  });
});

it("saves named fields and an authenticator key only in the protected value", async () => {
  botSecrets.put.mockResolvedValue(rows[3]);
  await render();
  await click("credential-add");
  await type("credential-name", "member");
  await type("credential-origin", "https://members.example.test");
  await type("credential-auth-type", "login");
  await type("credential-username", "member-123");
  await type("credential-value", FAKE_VALUE);
  const addField = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Add field",
  )!;
  await act(async () => addField.click());
  await type("credential-field-label-2", "PIN");
  await type("credential-field-value-2", "1234");
  await type("credential-otp", "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  expect(byTestId<HTMLInputElement>("credential-field-value-2").type).toBe("password");
  await click("credential-add-save");
  const input = botSecrets.put.mock.calls[0]![0];
  expect(JSON.parse(input.value)).toEqual({
    fields: [
      { label: "Username", value: "member-123", hidden: false },
      { label: "Password", value: FAKE_VALUE, hidden: true },
      { label: "PIN", value: "1234", hidden: true },
    ],
    otp: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  });
  expect(JSON.stringify(input.destination)).not.toContain(FAKE_VALUE);
  expect(container.querySelector('[data-testid="credential-otp"]')).toBeNull();
});
it("clears a protected draft when the credential owner changes", async () => {
  await render();
  await click("credential-add");
  await type("credential-value", FAKE_VALUE);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <BotCredentialsSection botId="bot-2" />
      </QueryClientProvider>,
    ),
  );
  expect(container.querySelector('[data-testid="credential-value"]')).toBeNull();
  await click("credential-add");
  expect(byTestId<HTMLInputElement>("credential-value").value).toBe("");
});
