// @vitest-environment jsdom

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import type { DesktopSetupLocale } from "@rakazo/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { ES_MESSAGES } from "./main/locales/es.js";
import { HE_MESSAGES } from "./main/locales/he.js";

const markup = readFileSync(path.join(import.meta.dirname, "setup-renderer", "setup.html"), "utf8");
const script = readFileSync(path.join(import.meta.dirname, "setup-renderer", "setup.js"), "utf8");
const accountUrl = "https://accounts.example.com";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`Missing setup element: ${id}`);
  return found as T;
}

function makeBridge(saved: { mode: "existing"; serverUrl: string } | null = null) {
  return {
    platform: "darwin",
    locale: undefined as DesktopSetupLocale | undefined,
    state: vi.fn(async () => ({
      defaultLocalUrl: "http://127.0.0.1:45173",
      taskiloServerUrl: accountUrl,
      saved,
    })),
    save: vi.fn(async () => ({ ok: true })),
    test: vi.fn(),
    quit: vi.fn(),
    openLink: vi.fn(),
    stack: {
      state: vi.fn(async () => ({ phase: "idle", output: [] as string[] })),
      start: vi.fn(async () => ({ phase: "docker-missing", output: [] as string[] })),
      onChange: vi.fn(),
    },
  };
}

function mount(bridge?: ReturnType<typeof makeBridge>) {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  document.body.innerHTML = parsed.body.innerHTML;
  document.title = parsed.title;
  runInNewContext(script, {
    window: { rakazoSetup: bridge, close: vi.fn() },
    document,
    HTMLInputElement,
    HTMLElement,
    NodeFilter,
    setTimeout,
  });
}

function select(id: string) {
  element<HTMLInputElement>(id).click();
}

function submit() {
  element("setup").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function ready() {
  await vi.waitFor(() => expect(element<HTMLButtonElement>("continue").disabled).toBe(false));
}

afterEach(() => {
  document.body.innerHTML = "";
});

it.each([
  ["es", "ltr", ES_MESSAGES],
  ["he", "rtl", HE_MESSAGES],
] as const)(
  "localizes %s setup, accessibility and dynamic headers without changing the save",
  async (lang, dir, messages) => {
    const bridge = makeBridge();
    bridge.locale = { lang, dir, messages };
    mount(bridge);
    expect(document.documentElement.lang).toBe(lang);
    expect(document.documentElement.dir).toBe(dir);
    expect(document.title).toBe(messages["Set up Taskilo"]);
    expect(document.querySelector("h1")?.textContent).toBe(messages["Welcome to Taskilo"]);
    expect(element("stack-details").getAttribute("aria-label")).toBe(messages["Technical details"]);
    await ready();
    expect(element("continue").textContent).toBe(messages.Continue);
    select("mode-existing");
    element<HTMLInputElement>("server-url").value = "https://custom.example.com";
    expect(element("server-url").dir).toBe("ltr");
    element("add-header").click();
    const [name, value] = element("header-rows").querySelectorAll("input");
    expect(name!.placeholder).toBe(messages["Header name"]);
    expect(value!.getAttribute("aria-label")).toBe(messages.Value);
    expect(value!.type).toBe("password");
    name!.value = "X-Test";
    value!.value = "synthetic-header-value";
    expect(element("header-rows").textContent).not.toContain("synthetic-header-value");
    submit();
    expect(bridge.save).toHaveBeenCalledWith({
      mode: "existing",
      serverUrl: "https://custom.example.com",
      headers: { "X-Test": "synthetic-header-value" },
    });
  },
);

it("treats catalog markup as text and ignores inherited and malformed translations", async () => {
  const bridge = makeBridge();
  const messages = Object.assign(Object.create({ "Check connection": "inherited" }), {
    "Welcome to Taskilo": '<img src="missing" onerror="unsafe()">',
    Continue: "<script>unsafe()</script>",
    "Header name": { unsafe: true },
  }) as Record<string, string>;
  bridge.locale = { lang: "en", dir: "ltr", messages };
  mount(bridge);
  await ready();
  expect(document.querySelector("h1")?.textContent).toBe(messages["Welcome to Taskilo"]);
  expect(document.querySelector("h1 img")).toBeNull();
  expect(element("continue").querySelector("script")).toBeNull();
  expect(element("continue").textContent).toBe(messages.Continue);
  select("mode-existing");
  expect(element("check").textContent).toBe("Check connection");
  element("add-header").click();
  expect(element("header-rows").querySelector("input")?.placeholder).toBe("Header name");
});

it("translates pushed setup phases and retry controls while retaining technical output verbatim", async () => {
  const bridge = makeBridge();
  bridge.locale = { lang: "es", dir: "ltr", messages: ES_MESSAGES };
  mount(bridge);
  await ready();
  select("mode-new");
  const raw = "<strong>synthetic Docker output</strong>";
  bridge.stack.state
    .mockResolvedValueOnce({ phase: "pulling", output: [raw] })
    .mockResolvedValueOnce({ phase: "docker-missing", output: [raw] });
  const notify = bridge.stack.onChange.mock.calls[0]?.[0] as () => void;
  notify();
  await vi.waitFor(() =>
    expect(element("stack-phase").textContent).toBe(ES_MESSAGES["Downloading Taskilo…"]),
  );
  element("stack-details").click();
  expect(element("stack-output").textContent).toBe(raw);
  expect(element("stack-output").querySelector("strong")).toBeNull();
  expect(element("stack-output").dir).toBe("ltr");
  notify();
  await vi.waitFor(() =>
    expect(element("continue").textContent).toBe(ES_MESSAGES["Download Docker Desktop"]),
  );
  expect(bridge.save).not.toHaveBeenCalled();
});

it("Taskilo needs no address or manual check and ignores an old custom address", async () => {
  const bridge = makeBridge();
  mount(bridge);
  await ready();
  element<HTMLInputElement>("server-url").value = "https://custom.example.com";
  select("mode-cloud");
  expect(element("panel-existing").hidden).toBe(true);
  expect(element("check").hidden).toBe(true);
  expect(element("continue").textContent).toBe("Continue");
  submit();
  await vi.waitFor(() => {
    expect(bridge.save).toHaveBeenCalledWith({ mode: "existing", serverUrl: accountUrl });
  });
  expect(bridge.test).not.toHaveBeenCalled();
  expect(bridge.stack.start).not.toHaveBeenCalled();
});

it("keeps manual addresses in the existing instance choice", async () => {
  const bridge = makeBridge();
  mount(bridge);
  await ready();
  expect(element("panel-existing").hidden).toBe(true);
  expect(element("check").hidden).toBe(true);
  select("mode-existing");
  expect(element("panel-existing").hidden).toBe(false);
  expect(element("check").hidden).toBe(false);
  element<HTMLInputElement>("server-url").value = "https://custom.example.com";
  submit();
  expect(bridge.save).toHaveBeenCalledWith({
    mode: "existing",
    serverUrl: "https://custom.example.com",
    headers: {},
  });
});

it("restores a saved Taskilo choice without exposing a server field", async () => {
  mount(makeBridge({ mode: "existing", serverUrl: accountUrl }));
  await ready();
  expect(element<HTMLInputElement>("mode-cloud").checked).toBe(true);
  expect(element("panel-existing").hidden).toBe(true);
  expect(element("continue").textContent).toBe("Continue");
});

it("restores a custom server in the existing instance panel", async () => {
  mount(makeBridge({ mode: "existing", serverUrl: "https://custom.example.com" }));
  await ready();
  expect(element<HTMLInputElement>("mode-existing").checked).toBe(true);
  expect(element("panel-existing").hidden).toBe(false);
  expect(element<HTMLInputElement>("server-url").value).toBe("https://custom.example.com");
});

it("does not enable native actions in a browser-only preview", () => {
  mount();
  select("mode-cloud");
  expect(element<HTMLButtonElement>("continue").disabled).toBe(true);
  select("mode-existing");
  expect(element<HTMLButtonElement>("check").disabled).toBe(true);
  expect(element("status").textContent).toBe("Setup bridge unavailable.");
  expect(element<HTMLInputElement>("mode-existing").disabled).toBe(true);
  submit();
});

it("keeps Local separate and starts the local stack rather than hosted login", async () => {
  const bridge = makeBridge();
  bridge.stack.state.mockResolvedValue({ phase: "docker-missing", output: [] });
  mount(bridge);
  await ready();
  select("mode-cloud");
  select("mode-new");
  submit();
  await vi.waitFor(() => expect(bridge.stack.start).toHaveBeenCalledOnce());
  expect(bridge.save).not.toHaveBeenCalled();
});

it("starts on Taskilo Cloud and reveals local setup only on demand", async () => {
  mount(makeBridge());
  await ready();
  expect(element<HTMLInputElement>("mode-cloud").checked).toBe(true);
  expect(element("panel-new").hidden).toBe(true);
  expect(element<HTMLDetailsElement>("server-headers-section").open).toBe(false);
  expect(element("status").textContent).toBe("");
  select("mode-new");
  expect(element("panel-new").hidden).toBe(false);
});

it("loads the shared theme and logo directly in source previews", () => {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  const assets = parsed.querySelectorAll('link[rel="stylesheet"], link[rel="icon"], img');
  for (const asset of assets) {
    const relativePath = asset.getAttribute("href") ?? asset.getAttribute("src");
    expect(relativePath).not.toBeNull();
    expect(
      existsSync(path.resolve(import.meta.dirname, "setup-renderer", relativePath ?? "")),
    ).toBe(true);
  }
});

it("does not submit an empty built-in address before initialization finishes", () => {
  const bridge = makeBridge();
  bridge.state.mockReturnValue(new Promise(() => {}));
  mount(bridge);
  select("mode-cloud");
  expect(element<HTMLButtonElement>("continue").disabled).toBe(true);
  submit();
  expect(bridge.save).not.toHaveBeenCalled();
});

it("keeps saved header values out of the renderer and submits only explicit masked replacements", async () => {
  const bridge = makeBridge({
    mode: "existing",
    serverUrl: "https://custom.example.com",
    headerNames: ["X-Access"],
  } as Parameters<typeof makeBridge>[0]);
  mount(bridge);
  await ready();
  expect(element("add-header").textContent).toBe("Replace headers");
  expect(element("saved-header-names").textContent).toContain("X-Access");
  expect(element("header-rows").children.length).toBe(0);
  submit();
  expect(bridge.save).toHaveBeenCalledWith({
    mode: "existing",
    serverUrl: "https://custom.example.com",
  });
  await ready();
  element("add-header").click();
  const [name, value] = element("header-rows").querySelectorAll("input");
  expect(value?.type).toBe("password");
  name!.value = "X-Access";
  value!.value = "fake-replacement";
  submit();
  expect(bridge.save).toHaveBeenLastCalledWith({
    mode: "existing",
    serverUrl: "https://custom.example.com",
    headers: { "X-Access": "fake-replacement" },
  });
  await ready();
  element("clear-headers").click();
  submit();
  expect(bridge.save).toHaveBeenLastCalledWith({
    mode: "existing",
    serverUrl: "https://custom.example.com",
    headers: {},
  });
});
it("clears header drafts when selecting another server", async () => {
  const bridge = makeBridge({ mode: "existing", serverUrl: "https://custom.example.com" });
  mount(bridge);
  await ready();
  element("add-header").click();
  const [name, value] = element("header-rows").querySelectorAll("input");
  name!.value = "X-Access";
  value!.value = "fake-replacement";
  element<HTMLInputElement>("server-url").value = "https://other.example.com";
  element("server-url").dispatchEvent(new Event("input", { bubbles: true }));
  expect(element("header-rows").children.length).toBe(0);
  submit();
  expect(bridge.save).toHaveBeenLastCalledWith({
    mode: "existing",
    serverUrl: "https://other.example.com",
    headers: {},
  });
});
