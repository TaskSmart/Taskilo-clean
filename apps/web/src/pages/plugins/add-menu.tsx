import { Trans, useLingui } from "@lingui/react/macro";
import type { McpSourcePreset } from "@rakazo/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@rakazo/ui-web";
import { FileCode, GitFork, Globe, Network, Plug, Plus, Search, Settings2 } from "lucide-react";
import { PluginLogo } from "../../components/integrations/plugin-marketplace";
import type { SourceKind } from "./source-form";

/** The + menu: a plugin from GitHub, a custom connector, or the MCP and domain catalogs. */
export function AddMenu({
  presets,
  onGithub,
  onSource,
  onBrowseMcp,
  onDomainSearch,
  onOpenMcp,
}: {
  presets: McpSourcePreset[];
  onGithub: () => void;
  onSource: (kind: SourceKind, preset?: McpSourcePreset) => void;
  onBrowseMcp: () => void;
  /** Only where the deployment offers the domain catalog. */
  onDomainSearch?: () => void;
  onOpenMcp?: () => void;
}) {
  const { t } = useLingui();
  const githubLogo = presets.find(({ id }) => id === "github")?.logo;
  const iconClass = "size-5 p-0.5 text-muted-foreground";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t`Add custom`} />}
      >
        <Plus />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onGithub}>
          {githubLogo ? (
            <PluginLogo name="GitHub" logo={githubLogo} size="menu" />
          ) : (
            <GitFork aria-hidden className={iconClass} />
          )}
          <Trans>From GitHub</Trans>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onSource("mcp")}>
          <Plug aria-hidden className={iconClass} />
          <Trans>MCP server</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSource("api")}>
          <FileCode aria-hidden className={iconClass} />
          OpenAPI
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onSource("graphql")}>
          <Network aria-hidden className={iconClass} />
          GraphQL
        </DropdownMenuItem>
        {presets.map((preset) => (
          <DropdownMenuItem key={preset.id} onClick={() => onSource("mcp", preset)}>
            <PluginLogo name={preset.name} logo={preset.logo} size="menu" />
            {preset.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onBrowseMcp}>
          <Search aria-hidden className={iconClass} />
          <Trans>Browse MCP servers</Trans>
        </DropdownMenuItem>
        {onDomainSearch ? (
          <DropdownMenuItem onClick={onDomainSearch}>
            <Globe aria-hidden className={iconClass} />
            <Trans>Search by domain</Trans>
          </DropdownMenuItem>
        ) : null}
        {onOpenMcp ? (
          <DropdownMenuItem onClick={onOpenMcp}>
            <Settings2 aria-hidden className={iconClass} />
            <Trans>Manage MCP servers</Trans>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
