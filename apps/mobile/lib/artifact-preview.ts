import {
  isAttachmentAudioMimeType,
  isAttachmentImageMimeType,
  isAttachmentVideoMimeType,
} from "@rakazo/contracts";
import type { File } from "expo-file-system";

export type ArtifactPreviewContent =
  | { kind: "html"; html: string }
  | { kind: "markdown"; text: string }
  | { kind: "audio"; uri: string }
  | { kind: "video"; uri: string }
  | { kind: "image"; uri: string }
  | { kind: "pdf"; uri: string }
  | { kind: "unsupported" };

export async function computeArtifactPreview(
  mimeType: string,
  file: File,
): Promise<ArtifactPreviewContent> {
  if (mimeType === "text/html") return { kind: "html", html: await file.text() };
  if (mimeType === "text/markdown") return { kind: "markdown", text: await file.text() };
  if (mimeType === "application/pdf") return { kind: "pdf", uri: file.uri };
  if (isAttachmentAudioMimeType(mimeType)) return { kind: "audio", uri: file.uri };
  if (isAttachmentVideoMimeType(mimeType)) return { kind: "video", uri: file.uri };
  if (isAttachmentImageMimeType(mimeType)) return { kind: "image", uri: file.uri };
  return { kind: "unsupported" };
}
