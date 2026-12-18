import { useObjectUrl } from "../lib/pages/use-object-url";

/** Protected bytes are fetched through the artifact API; playback never loads a remote URL. */
export function AudioFilePlayer({
  bytes,
  mimeType,
  name,
}: {
  bytes: Uint8Array;
  mimeType: string;
  name: string;
}) {
  const url = useObjectUrl(bytes, mimeType);
  return url ? (
    <div className="grid h-full place-items-center p-6">
      {/* biome-ignore lint/a11y/useMediaCaption: Uploaded audio may not have an accompanying transcript. */}
      <audio key={url} controls preload="metadata" src={url} aria-label={name} />
    </div>
  ) : null;
}
