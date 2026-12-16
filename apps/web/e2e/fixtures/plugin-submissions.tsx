import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { selectSpace } from "../../src/lib/query/rpc";
import { PluginSubmissionsPage } from "../../src/pages/PluginSubmissions";
import "../../src/styles.css";

selectSpace("fixture-space");
applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);
void bootstrapI18n("en").then(() =>
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>
        <PluginSubmissionsPage />
      </MemoryRouter>
    </I18nProvider>,
  ),
);
