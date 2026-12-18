import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

const source = readFileSync(
  new URL("../../../infra/sandboxes/computer/rakazo-page-browser", import.meta.url),
  "utf8",
);
function expression(name: string): string {
  const line = source.split(`\n${name} = `)[1];
  const body = line?.split('r"""')[1]?.split('"""')[0];
  if (!body) throw new Error(`Missing browser expression ${name}`);
  return line?.startsWith('"(() => {" + CODE_BOXES')
    ? `(() => {${expression("CODE_BOXES")}${body}`
    : body;
}

function fixture(html: string) {
  const dom = new JSDOM(html, {
    url: "https://typing.example.test",
    pretendToBeVisual: true,
    runScripts: "outside-only",
  });
  dom.window.Element.prototype.getBoundingClientRect = () => ({ width: 40, height: 20 }) as DOMRect;
  const run = (name: string, token: string, text = "") =>
    vm.runInContext(
      expression(name)
        .replaceAll("TOKEN", token)
        .replace("WHOLE", String(Array.from(text).length > 1))
        .replace("HAS_TEXT", String(text.length > 0))
        .replace("HAS_KEYS", String(/[^\r\n]/.test(text)))
        .replace("TEXT", () => JSON.stringify(text)),
      dom.getInternalVMContext(),
    );
  const browser = {
    beginType(el: HTMLElement, token: string, text: string) {
      run("WATCH_FOCUS", token);
      el.focus();
      return run("TYPE_START", token, text);
    },
    checkType: (token: string) => run("TYPE_CHECK", token),
    endType: (token: string, text: string) => run("TYPE_DONE", token, text),
    masked: () => run("PAGE_STATE", "").masked,
  };
  return {
    dom,
    browser,
    ref: (name: string) =>
      dom.window.document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!,
    close: () => dom.window.close(),
  };
}

it("replaces saved prefixes and ends verification after the final key", () => {
  const f = fixture('<input aria-label="Email"><input aria-label="Other">');
  try {
    const ref = f.ref("Email");
    ref.setAttribute("data-rakazo-filled", "");
    (ref as HTMLInputElement).value = "saved-private-prefix";
    expect(f.browser.masked()).toContain("saved-private-prefix");
    expect(f.browser.beginType(ref, "step", "suffix")).toEqual({ multiline: false });
    expect(f.browser.checkType("step")).toBe(true);
    const input = f.dom.window.document.querySelector("input")!;
    input.setRangeText("suffix");
    expect(f.browser.endType("step", "suffix")).toEqual({ kept: true });
    expect((f.ref("Email") as HTMLInputElement).value).not.toContain("saved-private-prefix");
    expect(() => f.browser.checkType("step")).toThrow(/Typing stopped: page/);
  } finally {
    f.close();
  }
});
it("stops when focus leaves the original field or the document starts leaving", () => {
  const f = fixture('<input aria-label="First"><input aria-label="Other">');
  try {
    const ref = f.ref("First");
    f.browser.beginType(ref, "focus", "x");
    f.dom.window.document.querySelectorAll("input")[1]!.focus();
    expect(() => f.browser.checkType("focus")).toThrow(/Typing stopped: focus/);
    f.browser.beginType(ref, "page", "x");
    const event = new f.dom.window.Event("beforeunload");
    Object.defineProperty(event, "returnValue", { value: "" });
    f.dom.window.dispatchEvent(event);
    expect(() => f.browser.checkType("page")).toThrow(/Typing stopped: page/);
  } finally {
    f.close();
  }
});
it("replaces only the matching whole code and rejects focus in a second numbered group", () => {
  const code = (value: string) =>
    Array.from(
      { length: 4 },
      (_, i) => `<input maxlength="1" aria-label="Code ${i + 1}" value="${value}">`,
    ).join("");
  const f = fixture(
    `<section>${code("9")}${code("8")}<input maxlength="2" aria-label="Initial" value="Q"></section>`,
  );
  try {
    const ref = f.dom.window.document.querySelector("input")!;
    f.browser.beginType(ref, "code", "1234");
    const fields = [...f.dom.window.document.querySelectorAll("input")];
    expect(fields.slice(0, 4).map((el) => el.value)).toEqual(["", "", "", ""]);
    expect(fields.slice(4).map((el) => el.value)).toEqual(["8", "8", "8", "8", "Q"]);
    fields[4]!.focus();
    expect(() => f.browser.checkType("code")).toThrow(/Typing stopped: focus/);
    fields.slice(0, 4).forEach((el, i) => {
      el.focus();
      expect(f.browser.checkType("code")).toBe(true);
      el.value = String(i + 1);
    });
    expect(f.browser.endType("code", "1234")).toEqual({ kept: true });
  } finally {
    f.close();
  }
});
it("follows rerendered unnamed code fields under the same bounded container", () => {
  const fields =
    '<input aria-label="Verification digit 1" maxlength="1"><input maxlength="1"><input maxlength="1"><input maxlength="1">';
  const f = fixture(`<section>${fields}</section>`);
  try {
    f.browser.beginType(f.dom.window.document.querySelector("input")!, "code", "1234");
    const section = f.dom.window.document.querySelector("section")!;
    section.innerHTML = fields;
    [...section.querySelectorAll("input")].forEach((el, i) => {
      el.focus();
      expect(f.browser.checkType("code")).toBe(true);
      el.value = String(i + 1);
    });
    expect(f.browser.endType("code", "1234")).toEqual({ kept: true });
  } finally {
    f.close();
  }
});
it("detects refused characters while accepting displayed formatting", () => {
  const f = fixture('<input aria-label="Code">');
  try {
    const ref = f.ref("Code"),
      input = f.dom.window.document.querySelector("input")!;
    f.browser.beginType(ref, "short", "1234");
    input.value = "12";
    expect(f.browser.endType("short", "1234")).toEqual({ kept: false });
    input.value = "";
    f.browser.beginType(ref, "formatted", "ab12");
    input.value = "AB-12";
    expect(f.browser.endType("formatted", "ab12")).toEqual({ kept: true });
  } finally {
    f.close();
  }
});
it("refuses dropdowns and fields changed by focus handlers before native dispatch", () => {
  const f = fixture(
    '<select aria-label="Choice"><option>One</option></select><input aria-label="First"><input aria-label="Other">',
  );
  try {
    expect(() => f.browser.beginType(f.ref("Choice"), "select", "x")).toThrow(/Use fill/);
    const inputs = f.dom.window.document.querySelectorAll("input");
    inputs[0]!.addEventListener("focus", () => inputs[1]!.focus());
    expect(() => f.browser.beginType(f.ref("First"), "focus", "x")).toThrow(/focus/);
  } finally {
    f.close();
  }
});

it("keeps a saved prefix masked when the page rerenders its field after a key", () => {
  const f = fixture('<input aria-label="Email">');
  try {
    const ref = f.ref("Email");
    ref.setAttribute("data-rakazo-filled", "");
    (ref as HTMLInputElement).value = "saved-private-prefix";
    expect(f.browser.masked()).toContain("saved-private-prefix");
    let field = f.dom.window.document.querySelector("input")!;
    field.outerHTML = `<input aria-label="Email" value="${field.value}">`;
    f.browser.beginType(f.ref("Email"), "rerender", "x");
    field = f.dom.window.document.querySelector("input")!;
    field.setRangeText("x");
    field.outerHTML = `<input aria-label="Email" value="${field.value}">`;
    expect(() => f.browser.checkType("rerender")).toThrow(/Typing stopped: focus/);
    expect((f.ref("Email") as HTMLInputElement).value).not.toContain("saved-private-prefix");
  } finally {
    f.close();
  }
});

it("keeps a late field usable outside the bounded code-widget scan", () => {
  const f = fixture(
    `<section>${'<input maxlength="1" aria-label="Earlier">'.repeat(205)}<input maxlength="1" aria-label="Late digit"></section>`,
  );
  try {
    const ref = f.ref("Late digit");
    expect(f.browser.beginType(ref, "late", "x")).toEqual({ multiline: false });
    expect(f.browser.checkType("late")).toBe(true);
  } finally {
    f.close();
  }
});
