import { I18nProvider } from "@lingui/react";
import { buildApprovalAskBlock } from "@rakazo/adapters/approval-ask";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { AskBlock } from "../../src/components/messages/AskCard";
import { AskCard } from "../../src/components/messages/AskCard";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import "../../src/styles.css";

applyResolvedAppearance(
  new URLSearchParams(location.search).get("theme") === "dark" ? "dark" : "light",
);
function Fixture() {
  const [blocks, setBlocks] = useState<AskBlock[]>([
    buildApprovalAskBlock(
      "shell-effect",
      "user_computer_shell",
      { command: "printf 'approved command'", cwd: "~/Documents" },
      [],
    ) as AskBlock,
    buildApprovalAskBlock(
      "app-effect",
      "user_computer_observe",
      { app: "com.apple.Safari" },
      [],
    ) as AskBlock,
  ]);
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4">
      {blocks.map((block, index) => (
        <div data-testid={`approval-${index}`} key={block.approvalEffectId}>
          <AskCard
            block={block}
            canDismiss={block.status !== "answered"}
            onDismiss={async () => setBlocks((current) => current.filter((item) => item !== block))}
            canAnswer={block.status !== "answered"}
            onAnswer={async (answer) =>
              setBlocks((current) =>
                current.map((value, i) =>
                  i === index ? { ...value, status: "answered", answer } : value,
                ),
              )
            }
          />
        </div>
      ))}
    </main>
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
