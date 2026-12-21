import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { ArtifactFileCard } from "../../src/components/messages/ArtifactFileCard";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import "../../src/styles.css";

applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);
void bootstrapI18n("en").then(() => {
  createRoot(document.getElementById("root")!).render(
    <I18nProvider i18n={i18n}>
      <main className="mx-auto max-w-2xl p-4">
        <ArtifactFileCard
          target={{ botId: "video-bot" }}
          artifactId="protected-video"
          name="Lighthouse.mp4"
          mimeType="video/mp4"
          size={1000}
        />
      </main>
    </I18nProvider>,
  );
});
