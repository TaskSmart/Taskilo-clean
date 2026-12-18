import { deferred } from "@rakazo/core/test-async";
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountSubmissionForms } from "./submission-form";

const fetcher = vi.fn();
function fixture(kind = "plugin") {
  document.body.innerHTML = `<section><form data-submission="${kind}" action="https://app.example.test/api/v1/plugin-submissions"><p data-summary role="alert"></p><button type="submit">Send</button></form><p data-done hidden tabindex="-1">Done</p></section>`;
  const form = document.querySelector("form")!;
  const values =
    kind === "plugin"
      ? {
          email: "author@example.test",
          name: "Example",
          source: "github.com/example/plugin",
          logo: "example.test/logo.svg",
          description: "Description",
          testing: "Try the fixture",
          tested: "on",
        }
      : { claim: "example", name: "Example", email: "owner@example.test", website: "example.test" };
  for (const [name, value] of Object.entries(values)) {
    const input = document.createElement("input");
    input.name = name;
    input.id = `field-${name}`;
    input.value = value;
    form.append(input);
  }
  mountSubmissionForms();
  return form;
}
async function submit(form: HTMLFormElement) {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(form.querySelector("button")!.disabled).toBe(false));
}
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  fetcher.mockResolvedValue({ ok: true });
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("normalizes bare URLs and sends only the shared validated shape without credentials", async () => {
  const form = fixture();
  await submit(form);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0]!;
  expect(url).toBe(form.action);
  expect(options).toMatchObject({
    credentials: "omit",
    referrerPolicy: "no-referrer",
    method: "POST",
  });
  expect(JSON.parse(options.body)).toMatchObject({
    source: "https://github.com/example/plugin",
    tested: true,
  });
  expect(form.hidden).toBe(true);
  expect(document.querySelector<HTMLElement>("[data-done]")!.hidden).toBe(false);
});
it("focuses invalid fields and clears validation on editing", async () => {
  const form = fixture();
  const email = form.elements.namedItem("email") as HTMLInputElement;
  email.value = "invalid";
  await submit(form);
  expect(fetcher).not.toHaveBeenCalled();
  expect(email.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(email);
  email.dispatchEvent(new Event("input", { bubbles: true }));
  expect(email.hasAttribute("aria-invalid")).toBe(false);
});
it("prevents duplicate requests and duplicate bindings", async () => {
  const form = fixture();
  const { promise, resolve: finish } = deferred<unknown>();
  fetcher.mockReturnValue(promise);
  mountSubmissionForms();
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  finish({ ok: true });
  await vi.waitFor(() => expect(form.hidden).toBe(true));
});
it.each([429, 400, 503])(
  "keeps failures retryable and never renders server HTML (%s)",
  async (status) => {
    const form = fixture();
    fetcher.mockResolvedValue({
      ok: false,
      status,
      json: async () => ({ message: "<script>secret</script>" }),
    });
    await submit(form);
    expect(form.hidden).toBe(false);
    expect(form.textContent).toContain(status === 429 ? "Too many requests" : "couldn't send");
    expect(form.querySelector("script")).toBeNull();
    fetcher.mockResolvedValue({ ok: true });
    await submit(form);
    expect(form.hidden).toBe(true);
  },
);
it("supports claims without the plugin confirmation checkbox", async () => {
  const form = fixture("claim");
  await submit(form);
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({
    claim: "example",
    name: "Example",
    email: "owner@example.test",
    website: "https://example.test",
  });
});
it("aborts on navigation and ignores late success", async () => {
  const form = fixture();
  const { promise, resolve: finish } = deferred<unknown>();
  fetcher.mockReturnValue(promise);
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  window.dispatchEvent(new Event("pagehide"));
  expect(fetcher.mock.calls[0]![1].signal.aborted).toBe(true);
  finish({ ok: true });
  await Promise.resolve();
  expect(form.hidden).toBe(false);
});
