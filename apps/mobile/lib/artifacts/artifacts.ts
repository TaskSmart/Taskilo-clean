import type { Artifact, ArtifactVersion, RpcInput, RpcOutput } from "@rakazo/contracts";

import type { ApiRequestContext } from "../api/api";

import { rpc } from "../api/api";

import type { MobileArtifactTarget } from "./artifact-open";

/**
 * An artifact travels as base64 inside the RPC body: up to the attachment limit (10 MiB) plus
 * a third of encoding overhead. The default RPC timeout is sized for small JSON replies and
 * gives up on a multi-megabyte photo over a relayed cellular link, so downloads get a budget
 * of their own.
 */
export const ARTIFACT_DOWNLOAD_TIMEOUT_MS = 120000;

export type MobileArtifactSummary = RpcOutput<"artifacts/listSpace">["items"][number];

export function listSpaceArtifacts(
  input: RpcInput<"artifacts/listSpace">,
  requestContext?: ApiRequestContext,
): Promise<RpcOutput<"artifacts/listSpace">> {
  return rpc<RpcOutput<"artifacts/listSpace">>(
    "artifacts/listSpace",
    input,
    requestContext ? { requestContext, skipSpaceAuthRecovery: true } : undefined,
  );
}

export function removeArtifact(
  artifactId: string,
  requestContext?: ApiRequestContext,
): Promise<{
  ok: true;
}> {
  return rpc<{
    ok: true;
  }>(
    "artifacts/remove",
    { artifactId },
    requestContext ? { requestContext, skipSpaceAuthRecovery: true } : undefined,
  );
}

/** Group scope wins: a bot-scoped read drops rows that also have a group id. */
export function artifactThreadTarget(
  artifact: Pick<Artifact, "botId" | "groupId">,
): MobileArtifactTarget | null {
  if (artifact.groupId) return { groupId: artifact.groupId };
  if (artifact.botId) return { botId: artifact.botId };
  return null;
}

/** Client-side search over an already-loaded page, matching the web Artifacts page. */
export function matchesArtifactQuery(
  item: Pick<Artifact, "name" | "description">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.description?.toLowerCase().includes(needle) ?? false)
  );
}

export type MobileArtifactWithContent = Artifact & { contentBase64: string };

export function listArtifactVersions(
  familyId: string,
  requestContext?: ApiRequestContext,
): Promise<ArtifactVersion[]> {
  return rpc<ArtifactVersion[]>(
    "artifacts/listVersions",
    { familyId },
    requestContext ? { requestContext, skipSpaceAuthRecovery: true } : undefined,
  );
}

export function getArtifactById(
  artifactId: string,
  requestContext?: ApiRequestContext,
): Promise<MobileArtifactWithContent> {
  return rpc<MobileArtifactWithContent>(
    "artifacts/getById",
    { artifactId },
    requestContext
      ? { requestContext, skipSpaceAuthRecovery: true, timeoutMs: 120_000 }
      : undefined,
  );
}
