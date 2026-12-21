import type { SecretStore } from "@rakazo/adapter-kit";
import type { McpConnector, McpOAuthBroker, OAuthMaterial } from "@rakazo/adapters";
import { recordMcpServerHealth } from "@rakazo/adapters";
import { mcpOAuthEnvReferences } from "@rakazo/contracts";
import type { McpServer, PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";

type Owner = { spaceId: string; userId: string };
type ProbeDeps = { prisma: PrismaClient; secrets: SecretStore; mcp?: Pick<McpConnector, "probe"> };
type OAuthSummary = Awaited<ReturnType<McpOAuthBroker["summaryFor"]>>;
const OAUTH_PENDING = "Connect this server's account to check it.";
const PROBE_FAILED = "Could not check this MCP server";

/** Saving is independent of installation, authorization and provider availability. */
export async function beginMcpServerProbe(
  deps: ProbeDeps,
  row: McpServer,
  actor: Owner,
  oauth: OAuthSummary,
): Promise<McpServer> {
  if (!deps.mcp || !row.enabled || row.spaceId !== actor.spaceId || row.userId !== actor.userId)
    return row;
  const shown = async (
    status: "unknown" | "installing" | "error",
    message: string | null,
  ): Promise<McpServer> => {
    await recordMcpServerHealth(deps.prisma, row.id, { status, message }, row.revision);
    return {
      ...row,
      healthStatus: status,
      healthMessage: message,
      healthToolCount: null,
      healthCheckedAt: new Date(),
    };
  };
  try {
    if (oauth.status !== "connected") {
      const secret = row.secretId
        ? await deps.prisma.secret.findFirst({
            where: { id: row.secretId, spaceId: actor.spaceId, userId: actor.userId },
          })
        : null;
      const material: OAuthMaterial = secret
        ? JSON.parse(await deps.secrets.load(secret.ciphertext, secret.id))
        : {};
      const needsGrant = [
        ...Object.values(material.env ?? {}),
        ...Object.values(material.files ?? {}),
      ].some((value) => mcpOAuthEnvReferences(value).fields.length > 0);
      if (
        needsGrant ||
        (oauth.clientId !== null &&
          !material.secret &&
          Object.keys(material.headers ?? {}).length === 0)
      )
        return shown("unknown", OAUTH_PENDING);
    }
    const display = row.transport === "stdio" ? await shown("installing", null) : row;
    void runAsTenant(actor, async () => {
      try {
        const current = await deps.prisma.mcpServer.findFirst({
          where: {
            id: row.id,
            spaceId: actor.spaceId,
            userId: actor.userId,
            revision: row.revision,
            enabled: true,
          },
        });
        if (current)
          await deps.mcp!.probe(current, { spaceId: actor.spaceId, userId: actor.userId });
      } catch {
        getLogger().error("mcp server probe failed", { "mcp.server.id": row.id });
        await recordMcpServerHealth(
          deps.prisma,
          row.id,
          { status: "error", message: PROBE_FAILED },
          row.revision,
        );
      }
    }).catch(() => {
      getLogger().error("mcp server probe failed", { "mcp.server.id": row.id });
    });
    return display;
  } catch {
    getLogger().error("mcp server probe failed", { "mcp.server.id": row.id });
    return shown("error", PROBE_FAILED);
  }
}
