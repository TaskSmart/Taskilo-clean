import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import type { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { browserSnapshotFromTool } from "./browser/browser-tools.js";
import { FakeBrowserProvider } from "./browser/fake-browser.js";
import { PageBrowserSession } from "./browser/page-browser-session.js";

function fixture(html: string) {
  const browser = new PageBrowserSession("https://controls.example.test", html);
  const dom = (browser as unknown as { dom: JSDOM }).dom;
  const change = (kind: "fill" | "type", ref: string, text: string, origin?: string) => {
    const result = browser.act([
      { kind, ref, text, ...(origin ? { origin, field: "username" as const } : {}) },
    ]);
    if (!result.ok) throw new Error(result.error);
  };
  return { browser, dom, change, close: () => browser.close() };
}

describe("in-process browser controls", () => {
  it("finds late controls by normalized names and includes their small form", () => {
    const f = fixture(
      `${Array.from({ length: 90 }, (_, i) => `<button>Earlier ${i}</button>`).join("")}<form><label>Livraison région<select><option>France</option><option>Kenya</option></select></label><button>Continue</button></form>`,
    );
    try {
      expect(f.browser.snapshot().elements).toHaveLength(80);
      const snap = f.browser.snapshot("LIVRAISON regi");
      expect(snap.elements.map((el) => el.role)).toEqual(["combobox", "button"]);
      expect(snap.tree).toContain("France");
      expect(f.browser.snapshot("unmatchedword").elements).toEqual([]);
    } finally {
      f.close();
    }
  });
  it("queries nearby context and dropdown options beyond the displayed list", () => {
    const f = fixture(
      `<section><h2>Delivery destination</h2><input aria-label="City"></section><select aria-label="Countries">${Array.from({ length: 130 }, (_, i) => `<option>${i === 129 ? "Zanzibar" : `Country ${i}`}</option>`).join("")}</select>`,
    );
    try {
      expect(f.browser.snapshot("destination").elements.map((el) => el.name)).toEqual(["City"]);
      expect(f.browser.snapshot("Zanzibar").elements.map((el) => el.name)).toEqual(["Countries"]);
    } finally {
      f.close();
    }
  });
  it("bounds option metadata and includes a selected tail option", () => {
    const long = `${"A".repeat(130)}Last`;
    const f = fixture(
      `<select aria-label="Country">${Array.from({ length: 150 }, (_, i) => `<option ${i === 149 ? "selected" : ""}>${i === 149 ? long : `Country ${i}`}</option>`).join("")}</select>`,
    );
    try {
      const node = f.browser.snapshot().elements[0]!;
      expect(node.optionsTotal).toBe(150);
      expect(node.options!.length).toBeLessThanOrEqual(101);
      expect(node.options!.find((option) => option.selected)?.label).toHaveLength(80);
      expect(node.options!.find((option) => option.selected)?.label).toContain("Last");
      expect(node.options!.every((option) => option.value === option.label)).toBe(true);
    } finally {
      f.close();
    }
  });
  it("fills exact labels and raw values while keeping selection on refusal", () => {
    const f = fixture(
      '<select aria-label="Country"><option value="ke">Kenya</option><option value="fr">France</option><option value="d" disabled>Disabled</option><optgroup disabled><option value="g">Group disabled</option></optgroup><option value="x">Duplicate</option><option value="y">Duplicate</option></select>',
    );
    try {
      const select = f.dom.window.document.querySelector("select")!;
      const ref = () => f.browser.snapshot().elements[0]!.ref;
      f.change("fill", ref(), "France");
      expect(select.value).toBe("fr");
      f.change("fill", ref(), "ke");
      expect(select.value).toBe("ke");
      for (const text of ["Missing", "Disabled", "Group disabled", "Duplicate"]) {
        expect(() => f.change("fill", ref(), text)).toThrow(/has no option|ambiguous|disabled/);
        expect(select.value).toBe("ke");
      }
      expect(() => f.change("type", ref(), "fr")).toThrow(/Use fill/);
      expect(select.value).toBe("ke");
      const stale = ref();
      f.browser.snapshot();
      expect(() => f.change("fill", stale, "fr")).toThrow(/ref/);
    } finally {
      f.close();
    }
  });
  it("keeps passwords and saved login values out of searchable text", () => {
    const f = fixture(
      '<input aria-label="Email"><input aria-label="Password" type="password" value="hiddenpasswordtoken">',
    );
    try {
      const ref = f.browser.snapshot().elements.find((el) => el.name === "Email")!.ref;
      f.change("fill", ref, "savedlogintoken", "https://controls.example.test");
      expect(f.browser.snapshot("savedlogintoken").elements).toEqual([]);
      expect(f.browser.snapshot("hiddenpasswordtoken").elements).toEqual([]);
      expect(JSON.stringify(f.browser.snapshot())).not.toContain("savedlogintoken");
    } finally {
      f.close();
    }
  });
  it("does not use hidden page text as query context", () => {
    const f = fixture(
      '<section><span style="display:none">hiddencontexttoken</span><input aria-label="City"></section>',
    );
    try {
      expect(f.browser.snapshot("hiddencontexttoken").elements).toEqual([]);
      expect(f.browser.snapshot().tree).not.toContain("hiddencontexttoken");
    } finally {
      f.close();
    }
  });
});

it("honors the saved field markers left by a prior page helper", () => {
  const f = fixture(
    '<input data-rakazo-filled aria-label="Email" value="legacylogintoken"><textarea data-rakazo-filled>legacytexttoken</textarea>',
  );
  try {
    expect(f.browser.snapshot("legacylogintoken").elements).toEqual([]);
    expect(f.browser.snapshot("legacytexttoken").elements).toEqual([]);
    const result = JSON.stringify(f.browser.snapshot());
    expect(result).not.toContain("legacylogintoken");
    expect(result).not.toContain("legacytexttoken");
  } finally {
    f.close();
  }
});

it("rechecks dropdown options after focus before selecting", () => {
  const f = fixture(
    '<select aria-label="Country"><option value="ke">Kenya</option><option value="fr">France</option></select>',
  );
  try {
    const select = f.dom.window.document.querySelector("select")!;
    const ref = f.browser.snapshot().elements[0]!.ref;
    select.addEventListener("focus", () => {
      select.options[1]!.disabled = true;
    });
    expect(() => f.change("fill", ref, "fr")).toThrow(/disabled/);
    expect(select.value).toBe("ke");
  } finally {
    f.close();
  }
});

it("bounds tool queries and retains the trusted download destination", async () => {
  const context: AdapterContext = {
    operationId: "query",
    traceId: "query",
    spaceId: "space",
    userId: "user",
    signal: new AbortController().signal,
  };
  const computer: ComputerRef = {
    id: "computer",
    botId: "bot",
    kind: "fake",
    providerRef: "computer",
  };
  const browser = new FakeBrowserProvider();
  const snapshot = vi.spyOn(browser, "snapshot");
  await browserSnapshotFromTool(
    browser,
    computer,
    context,
    { query: `  ${"a".repeat(250)}  `, downloads: "untrusted" },
    { downloads: { folder: "bots/bot/Downloads", botPath: (file) => file } },
  );
  expect(snapshot).toHaveBeenCalledWith(
    computer,
    { query: "a".repeat(200), downloads: "bots/bot/Downloads", signal: context.signal },
    context,
  );
});
