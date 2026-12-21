import { I18nProvider } from "@lingui/react";
import type { RakazoDesktop } from "@rakazo/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { PairedComputersSettings } from "../../src/components/PairedComputersSettings";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
applyResolvedAppearance(params.get("theme") === "dark" ? "dark" : "light");
if (params.has("desktop")) {
  let allowed = false;
  window.rakazoDesktop = {
    deviceAccess: {
      state: async () => ({ available: true, allowed, deviceId: "device_1", message: null }),
      setAllowed: async (value: boolean) => {
        allowed = value;
        return { available: true, allowed, deviceId: "device_1", message: null };
      },
      sessionChanged: async () => undefined,
    },
  } as RakazoDesktop;
}
void bootstrapI18n("en").then(() =>
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider i18n={i18n}>
        <main className="mx-auto max-w-2xl p-4">
          <PairedComputersSettings />
        </main>
      </I18nProvider>
    </QueryClientProvider>,
  ),
);
