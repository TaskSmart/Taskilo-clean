import { I18nProvider } from "@lingui/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import { selectSpace } from "../../src/lib/query/rpc";
import { PluginSubmissionsPage } from "../../src/pages/PluginSubmissions";
import "../../src/styles.css";

selectSpace("fixture-space");
applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);
void bootstrapI18n("en").then(() =>
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider i18n={i18n}>
        <MemoryRouter>
          <PluginSubmissionsPage />
        </MemoryRouter>
      </I18nProvider>
    </QueryClientProvider>,
  ),
);
