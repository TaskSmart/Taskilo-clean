import { modelIdentityLogo } from "@taskilo/brand";
import { Cpu, MessageCircle, Server } from "lucide-react";
import { useState } from "react";
import { cn } from "./lib/utils.js";

type LogoFallback = "model" | "server" | "message";
const fallbackIcons = { model: Cpu, server: Server, message: MessageCircle };

/** Decorative artwork alongside a visible service or model name. */
export function ProviderLogo({
  asset,
  fallback = "server",
  className,
}: {
  asset?: string | null;
  fallback?: LogoFallback;
  className?: string;
}) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const src =
    asset && /^[a-z0-9-]+$/.test(asset)
      ? new URL(`../../brand/assets/provider-logos/${asset}.png?no-inline`, import.meta.url).href
      : null;
  const Fallback = fallbackIcons[fallback];
  if (!src || failedSource === src)
    return <Fallback aria-hidden="true" className={cn("size-4 shrink-0", className)} />;
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn(
        "size-4 shrink-0 object-contain",
        !asset?.endsWith("-color") && "dark:invert",
        className,
      )}
      onError={() => setFailedSource(src)}
    />
  );
}

export function ModelProviderLogo({
  provider,
  maker,
  className,
}: {
  provider?: string | null;
  maker?: string;
  className?: string;
}) {
  return (
    <ProviderLogo
      asset={modelIdentityLogo(maker, provider)}
      fallback="model"
      className={className}
    />
  );
}
