import { IntegrationClaimInputSchema, PluginSubmissionInputSchema } from "@rakazo/contracts";

const mounted = new WeakSet<HTMLFormElement>();

/** Bind each rendered form once, including after Astro page navigation. */
export function mountSubmissionForms(scope: ParentNode = document) {
  for (const form of scope.querySelectorAll<HTMLFormElement>("form[data-submission]")) {
    if (mounted.has(form)) continue;
    mounted.add(form);
    const summary = form.querySelector<HTMLElement>("[data-summary]")!;
    const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    const done = form.parentElement!.querySelector<HTMLElement>("[data-done]")!;
    let busy = false;
    let disposed = false;
    let request: AbortController | undefined;
    const clear = () => {
      summary.textContent = "";
      for (const node of form.querySelectorAll("[aria-invalid]"))
        node.removeAttribute("aria-invalid");
      for (const node of form.querySelectorAll("[data-field-error]")) node.textContent = "";
    };
    form.addEventListener("input", clear);
    window.addEventListener(
      "pagehide",
      () => {
        disposed = true;
        request?.abort();
      },
      { once: true },
    );
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || disposed) return;
      clear();
      const values: Record<string, unknown> = {};
      for (const [key, value] of new FormData(form)) {
        if (typeof value === "string" && value.trim()) values[key] = value.trim();
      }
      if (form.dataset.submission === "plugin") values.tested = values.tested === "on";
      const result = (
        form.dataset.submission === "claim"
          ? IntegrationClaimInputSchema
          : PluginSubmissionInputSchema
      ).safeParse(values);
      if (!result.success) {
        summary.textContent = "Check the highlighted fields.";
        let first: HTMLElement | undefined;
        for (const issue of result.error.issues) {
          const name = String(issue.path[0]);
          const field = form.elements.namedItem(name);
          if (!(field instanceof HTMLElement)) continue;
          field.setAttribute("aria-invalid", "true");
          const error = document.getElementById(`${field.id}-error`);
          if (error && form.contains(error)) error.textContent = issue.message;
          first ??= field;
        }
        first?.focus();
        return;
      }
      busy = true;
      button.disabled = true;
      request = new AbortController();
      const timer = window.setTimeout(() => request?.abort(), 20_000);
      try {
        const response = await fetch(form.action, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(result.data),
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal: request.signal,
        });
        if (disposed) return;
        if (request.signal.aborted) throw new Error("Submission timed out");
        if (!response.ok) {
          summary.textContent =
            response.status === 429
              ? "Too many requests. Please try again later."
              : "We couldn't send your submission. Please try again.";
          return;
        }
        form.hidden = true;
        done.hidden = false;
        done.focus();
      } catch {
        if (!disposed) summary.textContent = "We couldn't send your submission. Please try again.";
      } finally {
        window.clearTimeout(timer);
        busy = false;
        if (!disposed) button.disabled = false;
      }
    });
  }
}
