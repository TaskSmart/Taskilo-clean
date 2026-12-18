import type { ArtifactVersion } from "@rakazo/contracts";
import type { File } from "expo-file-system";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ApiRequestContext } from "./api/api";
import { captureApiRequestContext, loadSessionToken } from "./api/api";
import { errorText } from "./api/user-error";
import { mobileRequestOwner, subscribeMobileRequestOwner } from "./api-request-owner";
import type { ArtifactPreviewContent } from "./artifact-preview";
import { computeArtifactPreview } from "./artifact-preview";
import { artifactCacheSession } from "./artifacts/artifact-cache-session";
import { writeArtifactCacheFile } from "./artifacts/artifact-open";
import type { MobileArtifactWithContent } from "./artifacts/artifacts";
import { getArtifactById, listArtifactVersions, removeArtifact } from "./artifacts/artifacts";
import { useI18n } from "./i18n/i18n";

export type ArtifactContentState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      artifact: MobileArtifactWithContent;
      file: File;
      preview: ArtifactPreviewContent;
    };

/** Artifact versions, bytes, and actions belong to the endpoint/login/Space that opened them. */
export function useArtifactDetail(artifactId: string) {
  const { t } = useI18n();
  const owner = useSyncExternalStore(
    subscribeMobileRequestOwner,
    mobileRequestOwner,
    mobileRequestOwner,
  );
  const identity = JSON.stringify([owner, artifactId]);
  const active = useRef(identity);
  active.current = identity;
  const mounted = useRef(true);
  const removing = useRef<string | null>(null);
  const scope = useRef<{
    identity: string;
    context: ApiRequestContext;
    namespace: readonly string[];
  } | null>(null);
  const [versionEntry, setVersions] = useState<{
    identity: string;
    versions: ArtifactVersion[];
  } | null>(null);
  const [selection, setSelection] = useState<{
    identity: string;
    id: string;
  } | null>(null);
  const selectedVersionId = selection?.identity === identity ? selection.id : null;
  const contentIdentity = JSON.stringify([identity, selectedVersionId]);
  const [entry, setContent] = useState<{
    identity: string;
    content: ArtifactContentState;
  } | null>(null);
  const isCurrent = () =>
    mounted.current && active.current === identity && mobileRequestOwner() === owner;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    const valid = () => !cancelled && isCurrent();
    scope.current = null;
    void (async () => {
      const context = await captureApiRequestContext();
      if (!valid()) return;
      const token = await loadSessionToken();
      if (!valid()) return;
      const namespace = await artifactCacheSession(token);
      if (!valid()) return;
      scope.current = {
        identity,
        context,
        namespace: [namespace, context.apiBase, context.headers["x-rakazo-space-id"] ?? "default"],
      };
      try {
        const versions = await listArtifactVersions(artifactId, context);
        if (!valid()) return;
        setVersions({ identity, versions });
        setSelection({ identity, id: versions[0]?.id ?? artifactId });
      } catch {
        if (valid()) setSelection({ identity, id: artifactId });
      }
    })().catch((error: unknown) => {
      if (valid())
        setContent({
          identity: JSON.stringify([identity, null]),
          content: {
            status: "error",
            message: errorText(error, t("Could not load this artifact.")),
          },
        });
    });
    return () => {
      cancelled = true;
    };
  }, [identity, t]);
  useEffect(() => {
    const request = scope.current;
    if (!selectedVersionId || request?.identity !== identity) return;
    let cancelled = false;
    const valid = () => !cancelled && isCurrent();
    setContent({ identity: contentIdentity, content: { status: "loading" } });
    void (async () => {
      const artifact = await getArtifactById(selectedVersionId, request.context);
      if (!valid()) return;
      const file = writeArtifactCacheFile(
        artifact.id,
        artifact.mimeType,
        artifact.contentBase64,
        request.namespace,
      );
      const preview = await computeArtifactPreview(artifact.mimeType, file);
      if (valid())
        setContent({
          identity: contentIdentity,
          content: { status: "ready", artifact, file, preview },
        });
    })().catch((error: unknown) => {
      if (valid())
        setContent({
          identity: contentIdentity,
          content: {
            status: "error",
            message: errorText(error, t("Could not load this artifact.")),
          },
        });
    });
    return () => {
      cancelled = true;
    };
  }, [identity, selectedVersionId, t]);
  const content: ArtifactContentState =
    entry?.identity === contentIdentity ? entry.content : { status: "loading" };
  return {
    versions: versionEntry?.identity === identity ? versionEntry.versions : null,
    content,
    isCurrent,
    selectVersion(id: string) {
      if (isCurrent()) setSelection({ identity, id });
    },
    async remove() {
      const request = scope.current;
      if (!isCurrent() || request?.identity !== identity || removing.current === identity)
        return false;
      removing.current = identity;
      try {
        await removeArtifact(artifactId, request.context);
        return isCurrent();
      } finally {
        if (removing.current === identity) removing.current = null;
      }
    },
  };
}
