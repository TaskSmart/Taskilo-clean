import type {
  TaskiloCompanionId,
  TaskiloMascotState,
  TaskiloPetAppearanceOverride,
} from "@taskilo/brand";
import {
  botCompanionId,
  TASKILO_COMPANIONS,
  TASKILO_MASCOT_CLASSES,
  taskiloCompanion,
  taskiloPetSvg,
} from "@taskilo/brand";
import type { CSSProperties } from "react";
import { useId } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.js";
import { cn } from "./lib/utils.js";

export const TASKILO_MARK_URL = new URL(
  "../../brand/assets/logos/taskilo-echo.svg",
  import.meta.url,
).href;

export function TaskiloCompanionAvatar({
  companionId,
  size,
  state,
  working = false,
  className,
  appearance,
}: {
  companionId: TaskiloCompanionId;
  size: number;
  state?: TaskiloMascotState;
  /** @deprecated Pass `state="working"`. */
  working?: boolean;
  className?: string;
  /** Layer-level color, antenna, and silhouette customizations. */
  appearance?: TaskiloPetAppearanceOverride;
}) {
  const paintId = useId();
  const companion = taskiloCompanion(companionId);
  const resolvedState = state ?? (working ? "working" : "idle");

  return (
    <div
      className={cn("taskilo-companion relative shrink-0 select-none", className)}
      data-state={resolvedState}
      data-companion={companionId}
      data-curious={companion.motion.curiousGaze ? "true" : "false"}
      role="img"
      aria-label={companion.name}
      style={
        {
          width: size,
          height: size,
          "--taskilo-blink-period": `${companion.motion.blinkPeriodSeconds}s`,
          "--taskilo-idle-period": `${Math.max(4.8, companion.motion.blinkPeriodSeconds + 1.2)}s`,
          "--taskilo-idle-lift": `${-companion.motion.idleLift}%`,
          "--taskilo-idle-tilt": `${companion.motion.idleTilt}deg`,
          "--taskilo-idle-tilt-negative": `${-companion.motion.idleTilt}deg`,
          "--taskilo-success-lift": `${-companion.motion.successLift}%`,
        } as CSSProperties
      }
    >
      <span
        aria-hidden="true"
        className="taskilo-companion-character absolute inset-0"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: Generated from a closed SVG schema; every customizable attribute is escaped in @taskilo/brand.
        dangerouslySetInnerHTML={{ __html: taskiloPetSvg(companionId, appearance, paintId) }}
      />
    </div>
  );
}

export function TaskiloCompanionPreview({
  companionId,
  selected,
  onClick,
}: {
  companionId: TaskiloCompanionId;
  selected?: boolean;
  onClick?: () => void;
}) {
  const companion = taskiloCompanion(companionId);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onClick}
            aria-label={companion.name}
            aria-description={companion.description}
            aria-pressed={selected ?? false}
            className={cn(
              "flex size-14 items-center justify-center rounded-xl border p-1 text-center transition-colors active:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "border-primary bg-secondary ring-2 ring-primary"
                : "border-border bg-card hover:bg-secondary/60",
            )}
          >
            <TaskiloCompanionAvatar companionId={companionId} size={42} />
          </button>
        }
      />
      <TooltipContent
        side="top"
        sideOffset={10}
        className="w-52 flex-col gap-1.5 rounded-2xl border border-border bg-popover p-4 text-center text-popover-foreground shadow-xl"
      >
        <TaskiloCompanionAvatar companionId={companionId} size={112} />
        <span className="text-body font-semibold">{companion.name}</span>
        <span className="text-caption leading-4 text-muted-foreground">
          {companion.description}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

export type { TaskiloMascotState };
export { botCompanionId, TASKILO_COMPANIONS, TASKILO_MASCOT_CLASSES };
