import { I18nProvider } from "@lingui/react";
import { Button } from "@rakazo/ui-web";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import { selectSpace } from "../../src/lib/query/rpc";
import { PluginsOverlay } from "../../src/pages/plugins/PluginsOverlay";
import { SkillsOverlay } from "../../src/pages/SkillsOverlay";
import "../../src/styles.css";

selectSpace("fixture-space");
applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);
function Fixture() {
  const [view, setView] = useState<"integrations" | "skills" | null>("integrations");
  return (
    <>
      <Button onClick={() => setView("integrations")}>Open integrations</Button>
      <Button onClick={() => setView("skills")}>Open skills</Button>
      {view === "integrations" ? <PluginsOverlay onClose={() => setView(null)} /> : null}
      {view === "skills" ? (
        <SkillsOverlay onClose={() => setView(null)} onSkillsChange={() => {}} />
      ) : null}
    </>
  );
}
void bootstrapI18n("en").then(() =>
  createRoot(document.getElementById("root")!).render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider i18n={i18n}>
        <Fixture />
      </I18nProvider>
    </QueryClientProvider>,
  ),
);
