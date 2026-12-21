import { useObjectUrl } from "../lib/pages/use-object-url";

/** Playback uses authenticated artifact bytes and releases the URL when closed. */
export function VideoFilePlayer({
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
    <div className="flex h-full min-h-0 items-center justify-center p-6">
      {/* biome-ignore lint/a11y/useMediaCaption: Generated clips may not have an accompanying transcript. */}
      <video
        key={url}
        controls
        playsInline
        preload="metadata"
        src={url}
        aria-label={name}
        className="h-full min-h-0 w-full object-contain"
      />
    </div>
  ) : null;
}
