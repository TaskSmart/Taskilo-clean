import type { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { PageBrowserSession } from "./browser/page-browser-session.js";

function fixture(html: string, scrolled = false) {
  const browser = new PageBrowserSession("https://snapshot.example.test", html);
  const dom = (browser as unknown as { dom: JSDOM }).dom;
  dom.window.Element.prototype.getBoundingClientRect = function () {
    const index = this.getAttribute("data-index");
    const y = scrolled && index !== null ? (Number(index) - 120) * 25 : 0;
    return { width: 100, height: 20, y, top: y, bottom: y + 20 } as DOMRect;
  };
  const click = (ref: string) => {
    const result = browser.act([{ kind: "click", ref }]);
    if (!result.ok) throw new Error(result.error);
  };
  return { browser, dom, click, close: () => browser.close() };
}
const sent = (tree: string) => JSON.stringify(tree).length - 2;

it("bounds escaped page text and long control descriptions while retaining full structured values", () => {
  const f = fixture(
    `<p>${"Quoted &quot; \\ 😀 ".repeat(2500)}</p><input aria-label="Details" value="${"v".repeat(2000)}">${Array.from({ length: 120 }, (_, i) => `<button aria-label="${"Long label ".repeat(20)} ${i}">Go</button>`).join("")}<button role="${"x".repeat(15000)}">Odd role</button>`,
  );
  try {
    const snapshot = f.browser.snapshot();
    expect(sent(snapshot.tree)).toBeLessThanOrEqual(10000);
    expect(snapshot.tree).toContain("[controls: showing");
    expect(snapshot.tree).toContain("[page text: showing");
    expect(snapshot.tree).toContain("Quoted");
    expect(snapshot.elements.find((el) => el.name === "Details")?.value).toHaveLength(2000);
    expect(snapshot.elements.length).toBeLessThanOrEqual(80);
    const unusual = f.browser.snapshot("Odd role");
    expect(unusual.elements[0]?.role).toHaveLength(80);
    expect(sent(unusual.tree)).toBeLessThanOrEqual(10000);
  } finally {
    f.close();
  }
});

it("reports query truncation and no matches, including bounded dropdown descriptions", () => {
  const f = fixture(
    `${Array.from({ length: 120 }, (_, i) => `<button>Target ${i} ${"label ".repeat(30)}</button>`).join("")}<select aria-label="Countries">${Array.from({ length: 150 }, (_, i) => `<option ${i === 149 ? "selected" : ""}>${"Country ".repeat(12)}${i}</option>`).join("")}</select>`,
  );
  try {
    const matches = f.browser.snapshot("Target");
    expect(matches.tree).toMatch(/controls matching "Target": showing \d+ of 120/);
    expect(sent(matches.tree)).toBeLessThanOrEqual(10000);
    const missing = f.browser.snapshot("nonexistent");
    expect(missing.elements).toEqual([]);
    expect(missing.tree).toContain('[no controls match "nonexistent"]');
    const countries = f.browser.snapshot("Countries");
    expect(sent(countries.tree)).toBeLessThanOrEqual(10000);
    expect(countries.tree).toContain("(selected)");
    expect(countries.tree).toContain("more");
    expect(
      countries.elements[0]?.options?.some(
        (option) => option.selected && option.label.endsWith("149"),
      ),
    ).toBe(true);
  } finally {
    f.close();
  }
});

it("samples controls near the view despite a fixed header and keeps exact fresh references", () => {
  const f = fixture(
    `<button id="header">Header</button>${Array.from({ length: 200 }, (_, i) => `<button data-index="${i}">Action ${i}</button>`).join("")}`,
    true,
  );
  try {
    const first = f.browser.snapshot();
    expect(first.elements.some((el) => el.name === "Action 120")).toBe(true);
    expect(first.elements.some((el) => el.name === "Header")).toBe(false);
    expect(first.elements.map((el) => Number(el.name.replace("Action ", "")))).toEqual(
      first.elements.map((el) => Number(el.name.replace("Action ", ""))).sort((a, b) => a - b),
    );
    const control = first.elements.find((el) => el.name === "Action 120")!;
    let clicks = 0;
    (f.dom.window.document.querySelector('[data-index="120"]') as HTMLButtonElement).onclick =
      () => {
        clicks++;
      };
    f.click(control.ref);
    expect(clicks).toBe(1);
    const query = f.browser.snapshot("Action 0");
    expect(query.elements.map((el) => el.name)).toEqual(["Action 0"]);
    expect(() => f.click(control.ref)).toThrow(/ref/);
    expect(clicks).toBe(1);
  } finally {
    f.close();
  }
});
