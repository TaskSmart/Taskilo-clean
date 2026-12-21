/** A share may read local provider data, never fetch a remote URI on the sender's behalf. */
export function isLocalShareUri(uri: string): boolean {
  try {
    const value = new URL(uri);
    return value.protocol === "content:"
      ? Boolean(value.hostname)
      : value.protocol === "file:" && !value.hostname && value.pathname.startsWith("/");
  } catch {
    return false;
  }
}
