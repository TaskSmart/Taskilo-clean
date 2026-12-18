import { rememberPartnerClick, rememberSignupAttribution } from "@rakazo/core/signup-attribution";

rememberSignupAttribution(window);
// Partner links on the affiliate program add their click id under this parameter.
rememberPartnerClick(window, "dub_id");

const posthogKey = import.meta.env.PUBLIC_POSTHOG_KEY?.trim();

if (posthogKey) {
  void import("posthog-js").then(({ default: posthog }) => {
    posthog.init(posthogKey, {
      api_host: import.meta.env.PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
      ui_host: "https://us.posthog.com",
      capture_pageview: "history_change",
      defaults: "2026-06-25",
      person_profiles: "identified_only",
    });

    window.addEventListener("taskilo:analytics", (event) => {
      if (!(event instanceof CustomEvent) || !event.detail || typeof event.detail !== "object")
        return;
      const detail = event.detail as {
        event?: unknown;
        properties?: Record<string, string | number | boolean>;
      };
      if (typeof detail.event === "string") posthog.capture(detail.event, detail.properties);
    });
  });
}

export function capture(event: string) {
  if (!posthogKey) return;
  void import("posthog-js").then(({ default: posthog }) => posthog.capture(event));
}
