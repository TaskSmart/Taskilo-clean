import type { ModelIdentity, ModelMark } from "@rakazo/core";
import { modelMakerId } from "@rakazo/core";
import { ModelProviderLogo } from "@rakazo/ui-web";
import { CpuIcon } from "lucide-react";

/** A model maker's mark in its brand color (or the text color), or a generic chip when it has none. */
export function ModelMarkIcon({ mark, className }: { mark?: ModelMark; className?: string }) {
  if (!mark) return <CpuIcon aria-hidden="true" className={className} />;
  return (
    <svg
      aria-hidden="true"
      viewBox={mark.viewBox}
      fill={mark.color ?? "currentColor"}
      className={className}
    >
      <path
        d={mark.path}
        fillRule={mark.evenOdd ? "evenodd" : undefined}
        clipRule={mark.evenOdd ? "evenodd" : undefined}
      />
    </svg>
  );
}

export function ModelIdentityLogo({
  model,
  className,
}: {
  model: ModelIdentity;
  className?: string;
}) {
  return (
    <ModelProviderLogo
      provider={model.provider}
      maker={modelMakerId(model)}
      className={className}
    />
  );
}
