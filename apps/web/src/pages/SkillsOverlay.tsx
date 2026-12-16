import { Trans, useLingui } from "@lingui/react/macro";
import type { AgentSkillCatalogEntry } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@rakazo/ui-web";
import { X } from "lucide-react";
import { useState } from "react";
import { PluginMarketplacePanel } from "../components/integrations/PluginMarketplacePanel";
import { AgentSkills } from "./space/KnowledgeSection";

export function SkillsOverlay({
  onClose,
  onSkillsChange,
  activeBotId,
}: {
  onClose: () => void;
  onSkillsChange: (skills: AgentSkillCatalogEntry[]) => void;
  activeBotId?: string;
}) {
  const { t } = useLingui();
  const [view, setView] = useState<"own" | "browse">("own");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex h-[760px] max-h-[calc(100%-2rem)] w-[960px] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-card p-0 sm:max-w-[960px]"
      >
        <DialogHeader className="flex-row items-center justify-between px-5 pt-5 sm:px-8 sm:pt-7">
          <DialogTitle className="text-heading2">
            <Trans>Skills</Trans>
          </DialogTitle>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label={t`Close`} />}>
            <X />
          </DialogClose>
        </DialogHeader>
        <fieldset className="flex gap-2 border-b px-5 py-4 sm:px-8" aria-label={t`Skills`}>
          <Button
            variant={view === "own" ? "secondary" : "ghost"}
            aria-pressed={view === "own"}
            onClick={() => setView("own")}
          >
            <Trans>Your skills</Trans>
          </Button>
          <Button
            variant={view === "browse" ? "secondary" : "ghost"}
            aria-pressed={view === "browse"}
            onClick={() => setView("browse")}
          >
            <Trans>Skill packs</Trans>
          </Button>
        </fieldset>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-8">
          {view === "own" ? (
            <AgentSkills onSkillsChange={onSkillsChange} />
          ) : (
            <PluginMarketplacePanel skillsOnly activeBotId={activeBotId} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
