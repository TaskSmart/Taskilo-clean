import type {
  BrowserActResult,
  BrowserActStep,
  BrowserNavigateResult,
  BrowserSnapshotNode,
  BrowserSnapshotResult,
} from "@rakazo/adapter-kit";

import type { PurchaseCardField } from "@rakazo/contracts";

import { JSDOM } from "jsdom";

const INTERACTIVE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "[role='button']",
  "[role='link']",
  "[role='textbox']",
  "[role='checkbox']",
  "[role='radio']",
  "[role='combobox']",
  "[role='menuitem']",
  "[contenteditable='true']",
].join(",");

const REOPEN_SAVED_SITE = "Open the saved site with browser_navigate, then fill again.";

const REOPEN_MERCHANT_SITE = "Open the merchant's checkout with browser_navigate, then fill again.";

const CARD_FIELD_MISSING =
  "No field for this card detail was found on the page. Pass its ref from browser_snapshot.";

const CARD_FIELD_AMBIGUOUS =
  "More than one field on the page takes this card detail. Pass its ref from browser_snapshot.";

const PAY_TOKEN_MISSING =
  "This checkout has no pay token field for this purchase's merchant. Take a fresh snapshot.";

/** Saved usernames are typed only into these input types. Textareas stay out: a username is an input. */
const USERNAME_INPUT_TYPES = new Set(["text", "email", "tel"]);

/** Card details are typed only into these; the CVC field is often a password input. */
const CARD_INPUT_TYPES = new Set(["text", "tel", "password"]);

const CARD_AUTOCOMPLETE: Record<PurchaseCardField, string> = {
  number: "cc-number",
  expiry: "cc-exp",
  cvc: "cc-csc",
  postal_code: "postal-code",
};

/** A saved-login or card fill declined before the page changed; reported as settled, not uncertain. */
class FillRefused extends Error {}

/** A step the page cannot take as asked, such as an option the dropdown does not have. */
class SettledStep extends Error {}

type DomWindow = JSDOM["window"];

type DomElement = InstanceType<DomWindow["Element"]>;

/** In-process page session used by fake/emulator browser adapters (offline). */
export class PageBrowserSession {
  private dom: JSDOM;

  private refs = new Map<string, DomElement>();

  /** Fields holding a saved login or card detail; snapshots never report their values. */
  private loginFilled = new WeakSet<DomElement>();

  private nextRef = 1;

  constructor(
    url = "about:blank",
    html = "<!doctype html><html><head><title></title></head><body></body></html>",
  ) {
    this.dom = new JSDOM(html, { url, contentType: "text/html", pretendToBeVisual: true });
  }

  close(): void {
    this.dom.window.close();
    this.refs.clear();
  }

  get url(): string {
    return this.dom.window.location.href;
  }

  get title(): string {
    return this.dom.window.document.title || "";
  }

  load(url: string, html: string): BrowserNavigateResult {
    this.dom.window.close();
    this.dom = new JSDOM(html, { url, contentType: "text/html", pretendToBeVisual: true });
    this.refs.clear();
    return { url: this.url, title: this.title };
  }

  snapshot(query?: string): BrowserSnapshotResult {
    const { elements, tree } = this.buildSnapshot(query?.trim().slice(0, 200));
    const account = payTokenAccount(this.dom.window);
    return {
      url: this.url,
      title: this.title,
      tree: account ? `${tree}\n${payTokenHint(account)}` : tree,
      elements,
    };
  }

  act(actions: BrowserActStep[]): BrowserActResult {
    let completed = 0;
    for (const action of actions) {
      const el = action.ref === undefined ? undefined : this.refs.get(action.ref);
      if (action.ref !== undefined && !el) {
        const snap = this.snapshot();
        return {
          ok: false,
          completed,
          url: snap.url,
          title: snap.title,
          tree: snap.tree,
          elements: snap.elements,
          error: `Stale element ref "${action.ref}": the page has changed since that snapshot. Use a ref from the page below.`,
          uncertain: false,
        };
      }
      try {
        if (action.kind === "pay_token") this.fillPayToken(action);
        else {
          if (action.kind === "fill" || action.kind === "type") this.checkFillOrigin(action);
          this.applyAction(el ?? this.cardField(action), action);
        }
      } catch (error) {
        const snap = this.snapshot();
        return {
          ok: false,
          completed,
          url: snap.url,
          title: snap.title,
          tree: snap.tree,
          elements: snap.elements,
          error: error instanceof Error ? error.message : String(error),
          ...(error instanceof FillRefused || error instanceof SettledStep
            ? { uncertain: false }
            : { fallback: "computer_act" as const }),
        };
      }
      completed += 1;
    }
    const snap = this.snapshot();
    return {
      ok: true,
      completed,
      url: snap.url,
      title: snap.title,
      tree: snap.tree,
      elements: snap.elements,
    };
  }

  private fillPayToken(
    action: Extract<
      BrowserActStep,
      {
        kind: "pay_token";
      }
    >,
  ): void {
    this.checkFillOrigin({ ...action, field: "card" });
    const win = this.dom.window;
    if (payTokenAccount(win) !== action.merchantAccountId) throw new FillRefused(PAY_TOKEN_MISSING);
    const input = win.document.querySelector(PAY_TOKEN_INPUT);
    if (!(input instanceof win.HTMLInputElement)) throw new FillRefused(PAY_TOKEN_MISSING);
    this.loginFilled.add(input);
    input.value = action.text;
    input.dispatchEvent(new win.Event("input", { bubbles: true }));
  }

  private checkFillOrigin(action: { origin?: string; field?: string }): void {
    const card = action.field === "card";
    if (!action.origin && !card) return;
    const page = new URL(this.url);
    const notHttps = card
      ? `A card can only be filled on HTTPS. ${REOPEN_MERCHANT_SITE}`
      : `Website logins can only be filled on HTTPS. ${REOPEN_SAVED_SITE}`;
    let saved: URL;
    try {
      saved = new URL(action.origin ?? "");
    } catch {
      throw new FillRefused(notHttps);
    }
    // Private-LAN HTTP never qualifies, even when the page origin matches.
    if (saved.protocol !== "https:" || page.protocol !== "https:") {
      throw new FillRefused(notHttps);
    }
    if (page.origin !== saved.origin) {
      throw new FillRefused(
        card
          ? `The page is not on the merchant's site for this purchase. ${REOPEN_MERCHANT_SITE}`
          : `This login is saved for ${saved.origin}; the page is on ${page.origin}. ${REOPEN_SAVED_SITE}`,
      );
    }
  }

  private cardField(action: BrowserActStep): DomElement {
    if (!("cardField" in action)) throw new Error("Element ref is required");
    const win = this.dom.window;
    const token = CARD_AUTOCOMPLETE[action.cardField];
    const matches = [...win.document.querySelectorAll("input")].filter(
      (input) =>
        CARD_INPUT_TYPES.has(input.type) &&
        !input.disabled &&
        !input.readOnly &&
        !isIgnored(win, input) &&
        (input.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/).includes(token),
    );
    if (matches.length === 0) throw new FillRefused(CARD_FIELD_MISSING);
    if (matches.length > 1) throw new FillRefused(CARD_FIELD_AMBIGUOUS);
    return matches[0]!;
  }

  private applyAction(el: DomElement, action: BrowserActStep): void {
    const win = this.dom.window;
    if (action.kind === "upload") {
      if (!(el instanceof win.HTMLInputElement) || el.type !== "file") {
        throw new Error("upload needs a file upload element from browser_snapshot");
      }
      if (action.paths.length > 1 && !el.multiple) {
        throw new Error("This file upload accepts one file");
      }
      // jsdom cannot build a FileList, so page handlers get named, empty files instead.
      const files = action.paths.map((path) => new win.File([], path.split("/").pop() ?? path));
      Object.defineProperty(el, "files", { configurable: true, value: files });
      el.dispatchEvent(new win.Event("input", { bubbles: true }));
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
      return;
    }
    if (action.kind === "click") {
      if (el instanceof win.HTMLAnchorElement && el.href) {
        const next = new URL(el.href, this.url);
        if (next.href !== this.url) {
          // jsdom does not load a new document on location changes. Fall back so
          // callers use computer_act on the live browser instead of a false success.
          throw new Error(
            "In-process page browser cannot navigate links. Use computer_act on the desktop browser.",
          );
        }
      }
      el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
      // Checkboxes toggle via jsdom activation behavior. Force radios on; do not
      // invert checkboxes after dispatchEvent (that would undo the activation).
      if (el instanceof win.HTMLInputElement && el.type === "radio") {
        el.checked = true;
      }
      return;
    }
    if (action.kind === "fill" || action.kind === "type") {
      const card = action.field === "card";
      if (action.origin || card) {
        if (
          ("disabled" in el && el.disabled === true) ||
          ("readOnly" in el && el.readOnly === true)
        ) {
          throw new FillRefused("Element is read-only");
        }
        const inputType = el instanceof win.HTMLInputElement ? el.type : "";
        if (card) {
          if (!CARD_INPUT_TYPES.has(inputType)) {
            throw new FillRefused("A card can only be typed into a card field.");
          }
        } else if (action.field === "code") {
          if (!USERNAME_INPUT_TYPES.has(inputType)) {
            throw new FillRefused(
              "A code can only be typed into a text, email, or telephone field.",
            );
          }
        } else if (action.field !== "username" && inputType !== "password") {
          // A password goes only into a password field, which never displays it.
          throw new FillRefused("A saved password can only be typed into a password field.");
        }
        if (
          action.field === "username" &&
          !USERNAME_INPUT_TYPES.has(inputType) &&
          !(el instanceof win.HTMLSelectElement)
        ) {
          throw new FillRefused(
            "A saved username can only be typed into a text, email, or telephone field, or chosen in a dropdown.",
          );
        }
      }
      const text = action.text;
      const formField = el instanceof win.HTMLInputElement || el instanceof win.HTMLTextAreaElement;
      if (formField) {
        // Fill and type both replace the field, and with it any saved login.
        if (action.origin) this.loginFilled.add(el);
        else this.loginFilled.delete(el);
        el.value = text;
        // A partly accepted login or card is not left on the page, as in the live helper.
        if (action.origin && el.value !== text) {
          el.value = "";
          throw new FillRefused(
            card
              ? "This field didn't accept the card, so it was cleared."
              : "This field didn't accept the saved login, so it was cleared.",
          );
        }
        el.dispatchEvent(new win.Event("input", { bubbles: true }));
        el.dispatchEvent(new win.Event("change", { bubbles: true }));
        return;
      }
      if (el instanceof win.HTMLSelectElement) {
        const norm = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
        // A saved login matches and lists only options that can be chosen, so a refusal never
        // repeats its value.
        if (action.kind === "type") throw new SettledStep("Use fill to choose a dropdown option.");
        el.focus();
        if (!el.isConnected || el.disabled)
          throw new SettledStep("The dropdown is disabled or missing.");
        const options = [...el.options].filter((o) => !action.origin || !unavailable(win, o));
        const exact = options.filter((o) => o.value === text);
        const labels = exact.length ? exact : options.filter((o) => optionLabel(o) === text);
        const matches = labels.length
          ? labels
          : options.filter(
              (o) => norm(optionLabel(o)) === norm(text) || norm(o.value) === norm(text),
            );
        if (matches.length > 1) throw new SettledStep("The dropdown choice is ambiguous.");
        const match = matches[0];
        if (!match && action.origin) {
          throw new FillRefused(
            `This dropdown has no option for this saved field. Its options: ${describeChoices(options)}.`,
          );
        }
        const hideChoice = this.loginFilled.has(el);
        if (!match) {
          throw new SettledStep(
            `This dropdown has no option "${text}". Its options: ${describeOptions(optionsOf(el, win, hideChoice))}.`,
          );
        }
        if (unavailable(win, match)) {
          throw new SettledStep(
            `The option "${optionLabel(match)}" is disabled. Its options: ${describeOptions(optionsOf(el, win, hideChoice))}.`,
          );
        }
        // The old choice goes: a multiple select would keep it otherwise.
        for (const option of el.options) option.selected = false;
        match.selected = true;
        // Snapshots never show which option a saved login chose, whatever the page later does.
        if (action.origin) this.loginFilled.add(el);
        el.dispatchEvent(new win.Event("input", { bubbles: true }));
        el.dispatchEvent(new win.Event("change", { bubbles: true }));
        return;
      }
      if (el.getAttribute("contenteditable") === "true") {
        el.textContent = text;
        el.dispatchEvent(new win.Event("input", { bubbles: true }));
        return;
      }
      throw new Error(`Ref ${action.ref} is not fillable`);
    }
    throw new Error(`Unsupported browser action ${action.kind}`);
  }

  private buildSnapshot(query?: string): { elements: BrowserSnapshotNode[]; tree: string } {
    this.refs.clear();
    const win = this.dom.window;
    const needle = normalizeQuery(query ?? "");
    const controls = [...win.document.querySelectorAll(INTERACTIVE_SELECTOR)]
      .filter((node) => !isIgnored(win, node))
      .map((node) => {
        const name = nameFor(win, node).slice(0, 200);
        const hidden = this.loginFilled.has(node) || node.hasAttribute("data-rakazo-filled");
        const value = hidden ? undefined : valueFor(win, node)?.slice(0, 2000);
        const select = node instanceof win.HTMLSelectElement ? node : null;
        const own =
          needle &&
          normalizeQuery(
            [name, value, ...(select ? [...select.options].map(optionLabel) : [])].join(" "),
          ).includes(needle);
        const nearby =
          needle &&
          !own &&
          normalizeQuery(safeContext(node.closest("section,fieldset,form"))).includes(needle);
        return { node, name, value, select, hidden, matches: own || nearby };
      });
    const forms = new Set(
      controls
        .filter((c) => c.matches)
        .map((c) => c.node.closest("form"))
        .filter(Boolean),
    );
    let shown = query
      ? controls.filter((c) => c.matches || forms.has(c.node.closest("form")))
      : controls;
    const total = shown.length;
    if (!query && total > 80) {
      const start = shown.findLastIndex((c) => c.node.getBoundingClientRect().bottom < 0) + 1;
      shown = shown.slice(Math.min(start, total - 80));
    }
    const elements: BrowserSnapshotNode[] = [];
    const lines: string[] = [];
    let room = query ? 8300 : 5500;
    for (const { node, name, value, select, hidden } of shown) {
      if (elements.length >= 80) break;
      const ref = `e${this.nextRef++}`;
      const role = roleFor(win, node).slice(0, 80);
      const entry: BrowserSnapshotNode = { ref, role, name, tag: node.tagName.toLowerCase() };
      if (value !== undefined) entry.value = value;
      let line = `- ${role} ${JSON.stringify(name.slice(0, 100))} [${ref}]`;
      if (value !== undefined) line += ` value=${JSON.stringify(value.slice(0, 100))}`;
      if (select) {
        const options = optionsOf(select, win, hidden);
        const listed = options.slice(0, 100);
        const tail = options.slice(100).find((o) => o.selected);
        if (tail) listed.push(tail);
        entry.options = listed.map((o) => ({
          ...o,
          label: shortLabel(o.label),
          value: shortLabel(o.value),
        }));
        if (options.length > listed.length) entry.optionsTotal = options.length;
        const description = describeOptions(entry.options);
        line +=
          " options: " +
          (description.length > 1500
            ? `${description.slice(0, 800)}…${description.slice(-700)}`
            : description);
        if (entry.optionsTotal) line += ` and ${entry.optionsTotal - listed.length} more`;
      }
      const cost = JSON.stringify(line).length;
      if (cost > room) break;
      room -= cost;
      this.refs.set(ref, node);
      elements.push(entry);
      lines.push(line);
    }
    const label = JSON.stringify(query);
    const title = query ? `controls matching ${label}` : "controls";
    const note =
      elements.length < total
        ? `[${title}: showing ${elements.length} of ${total}]`
        : !query
          ? ""
          : total
            ? `[${title}]`
            : `[no controls match ${label}]`;
    if (!query) {
      if (!lines.length) lines.push("(no interactive elements)");
      const body = safeContext(win.document.body, false, 10001);
      let end = body.length;
      while (end && JSON.stringify(body.slice(0, end)).length > room + 4000)
        end = Math.floor(end * 0.9);
      if (end) lines.unshift(body.slice(0, end));
      if (end < body.length) lines.unshift(`[page text: showing first ${end} characters]`);
    }
    if (note) lines.unshift(note);
    return { elements, tree: lines.join("\n") };
  }
}

function normalizeQuery(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}
function shortLabel(value: string) {
  return value.length > 80 ? `${value.slice(0, 50)}…${value.slice(-29)}` : value;
}

const PAY_TOKEN_INPUT = '.AiAgentPaymentSteering input[name="link_pay_token"]';

function payTokenAccount(win: DomWindow): string | null {
  const blocks = [...win.document.querySelectorAll(".AiAgentPaymentSteering")].filter((block) =>
    block.querySelector('input[name="link_pay_token"]'),
  );
  if (blocks.length !== 1) return null;
  const block = blocks[0]!;
  const holder = block.matches("[data-stripe-merchant-account]")
    ? block
    : block.querySelector("[data-stripe-merchant-account]");
  const account = holder?.getAttribute("data-stripe-merchant-account") ?? "";
  return /^acct_[A-Za-z0-9]{1,64}$/.test(account) ? account : null;
}

function isIgnored(win: DomWindow, el: DomElement): boolean {
  if (el instanceof win.HTMLInputElement && el.type === "hidden") return true;
  if (el instanceof win.HTMLInputElement && el.type === "file") return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return true;
  for (let parent: DomElement | null = el; parent; parent = parent.parentElement) {
    const style = win.getComputedStyle(parent);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")
      return true;
  }
  return false;
}

function optionLabel(option: { label: string; text: string }): string {
  return (option.label || option.text).replace(/\s+/g, " ").trim();
}

/** An option is out of reach when it, or the group it is in, is disabled. */
function unavailable(win: DomWindow, option: HTMLOptionElement): boolean {
  const group = option.parentElement;
  return option.disabled || (group instanceof win.HTMLOptGroupElement && group.disabled);
}

function optionsOf(
  select: {
    options: Iterable<HTMLOptionElement>;
  },
  win: DomWindow,
  hideChoice = false,
) {
  return [...select.options].map((option) => ({
    label: optionLabel(option),
    value: option.value,
    ...(option.selected && !hideChoice ? { selected: true } : {}),
    ...(unavailable(win, option) ? { disabled: true } : {}),
  }));
}

function describeOptions(options: NonNullable<BrowserSnapshotNode["options"]>): string {
  return options
    .map(
      (option) =>
        JSON.stringify(option.label) +
        (option.value !== option.label ? `=${JSON.stringify(option.value)}` : "") +
        (option.selected ? " (selected)" : "") +
        (option.disabled ? " (disabled)" : ""),
    )
    .join(", ");
}

/** The options a saved login could choose, as the live helper lists them: long labels keep their
 * start and end, and the list stops at about 2 KB. */
function describeChoices(options: HTMLOptionElement[]): string {
  const shown: string[] = [];
  let size = 0;
  for (const option of options) {
    const text = optionLabel(option);
    const part = JSON.stringify(shortLabel(text));
    if (size + part.length > 2000) {
      shown.push(`and ${options.length - shown.length} more`);
      break;
    }
    shown.push(part);
    size += part.length + 2;
  }
  return shown.join(", ") || "none";
}

function roleFor(win: DomWindow, el: DomElement): string {
  if (el instanceof win.HTMLInputElement && el.type === "file") return "file upload";
  const explicit = el.getAttribute("role");
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === "a") return "link";
  if (tag === "button") return "button";
  if (tag === "select") return "combobox";
  if (tag === "textarea") return "textbox";
  if (tag === "summary") return "button";
  if (tag === "input" && el instanceof win.HTMLInputElement) {
    const type = (el.type || "text").toLowerCase();
    if (type === "checkbox") return "checkbox";
    if (type === "radio") return "radio";
    if (type === "submit" || type === "button" || type === "reset") return "button";
    return "textbox";
  }
  return tag;
}

function nameFor(win: DomWindow, el: DomElement): string {
  const labelled = el
    .getAttribute("aria-labelledby")
    ?.split(/\s+/)
    .map((id) => safeContext(el.ownerDocument.getElementById(id), true))
    .filter(Boolean)
    .join(" ")
    .trim();
  if (labelled) return labelled.slice(0, 200);
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  if (el instanceof win.HTMLSelectElement) {
    return safeContext(el.labels?.[0] ?? null).slice(0, 200) || el.name || "select";
  }
  if (el instanceof win.HTMLInputElement || el instanceof win.HTMLTextAreaElement) {
    const label = safeContext(el.labels?.[0] ?? null);
    if (label) return label;
    if (el.placeholder?.trim()) return el.placeholder.trim();
    if (el.name?.trim()) return el.name.trim();
    return el.tagName.toLowerCase();
  }
  const text = safeContext(el);
  if (text) return text.slice(0, 120);
  return el.tagName.toLowerCase();
}

function safeContext(el: DomElement | null, referencedLabel = false, limit = 300): string {
  if (
    !el ||
    ["INPUT", "TEXTAREA", "HTML"].includes(el.tagName) ||
    (el.tagName === "BODY" && limit === 300)
  )
    return "";
  const win = el.ownerDocument.defaultView;
  const walker = el.ownerDocument.createTreeWalker(el, 4);
  let text = "";
  let visited = 0;
  while (text.length < limit && visited++ < 10000) {
    const node = walker.nextNode();
    if (!node) break;
    let parent = node.parentElement;
    let hidden = false;
    while (parent) {
      const style = win?.getComputedStyle(parent);
      if (
        ["INPUT", "TEXTAREA", "SCRIPT", "STYLE", "NOSCRIPT", "SELECT"].includes(parent.tagName) ||
        // A directly referenced label may itself be hidden. Never read hidden
        // descendants, form values, scripts or styles as part of that label.
        (!(referencedLabel && parent === el) &&
          (parent.hidden ||
            parent.getAttribute("aria-hidden") === "true" ||
            style?.display === "none" ||
            style?.visibility === "hidden" ||
            style?.opacity === "0"))
      ) {
        hidden = true;
        break;
      }
      if (parent === el) break;
      parent = parent.parentElement;
    }
    if (!hidden) text += ` ${node.textContent ?? ""}`;
  }
  return text.replace(/\s+/g, " ").trim().slice(0, limit);
}

function valueFor(win: DomWindow, el: DomElement): string | undefined {
  if (el instanceof win.HTMLInputElement) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked ? "checked" : "unchecked";
    if (el.type === "file") return Array.from(el.files ?? [], (file) => file.name).join(", ");
    if (el.type === "password") return el.value ? "••••" : "";
    return el.value;
  }
  if (el instanceof win.HTMLTextAreaElement || el instanceof win.HTMLSelectElement) return el.value;
  return undefined;
}

/**
 * In-process page sessions for fake/emulator providers.
 * Callers must pass an isolation key that includes bot identity on Team
 * Computers (see `pageBrowserSessionKey`), never the bare computer id alone.
 */
export class PageBrowserSessionStore {
  private readonly sessions = new Map<string, PageBrowserSession>();
  get(sessionKey: string): PageBrowserSession {
    let session = this.sessions.get(sessionKey);
    if (!session) {
      session = new PageBrowserSession();
      this.sessions.set(sessionKey, session);
    }
    return session;
  }
  clear(sessionKey?: string): void {
    if (sessionKey) {
      this.sessions.get(sessionKey)?.close();
      this.sessions.delete(sessionKey);
    } else {
      for (const session of this.sessions.values()) session.close();
      this.sessions.clear();
    }
  }
}

/**
 * Isolate page state per computer and running bot on Team Computers.
 * Prefer `context.botId` (the running bot). `computer.botId` is the home key and
 * is shared by every bot on a Team Computer, so it alone cannot isolate sessions.
 * Do not include screen-lease fences: the same bot reacquiring the computer must
 * keep the in-process page and element refs across renewals and takeover resumes.
 */
export function pageBrowserSessionKey(
  computer: {
    id: string;
    botId: string;
  },
  context?: {
    botId?: string;
  },
): string {
  const bot = context?.botId?.trim() || computer.botId;
  return `${computer.id}::${bot}`;
}

function payTokenHint(account: string): string {
  return `This checkout accepts a pay token: merchantAccountId "${account}".`;
}
