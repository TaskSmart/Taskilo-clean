export type PluginSourceRef = {
  gitUrl: string;
  ref?: string;
  subdir?: string;
};

function hasControlCharacters(value: string): boolean {
  return [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

export function safePath(path: string): string {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("%") ||
    path.includes(":") ||
    path.length > 2048 ||
    /[#?]/.test(path) ||
    path.split("/").some((p) => !p || p === "." || p === "..") ||
    hasControlCharacters(path)
  ) {
    throw new Error("Plugin paths must stay inside the plugin directory");
  }
  return path;
}

function validatePluginLocation(ref?: string, subdir?: string) {
  if (
    ref !== undefined &&
    (!ref ||
      ref.length > 200 ||
      ref.includes("..") ||
      /[%#?\\\s]/.test(ref) ||
      hasControlCharacters(ref))
  ) {
    throw new Error("Plugin ref is invalid");
  }
  if (subdir) safePath(subdir);
}

export function validatedRepository(source: PluginSourceRef): URL {
  const parsed = parsePluginSource(source.gitUrl);
  if (parsed.ref !== undefined || parsed.subdir !== undefined || source.gitUrl.includes("#"))
    throw new Error("Repository URL must not include a ref or directory");
  validatePluginLocation(source.ref, source.subdir);
  return new URL(parsed.gitUrl);
}

/** URL syntax: https://host/owner/repo[.git][@ref][#subdir].
 * GitHub's /tree/ref/subdir form is accepted for single-segment refs. */
export function parsePluginSource(source: string): PluginSourceRef {
  const input = source.trim();
  if (!input || input.length > 2048) throw new Error("Plugin source must be an HTTPS git URL");
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("Plugin source must be an HTTPS git URL");
  }
  if (url.protocol !== "https:") throw new Error("Plugin source must use HTTPS");
  if (url.username || url.password) throw new Error("Plugin source must not contain credentials");
  if (url.search || url.port)
    throw new Error("Plugin source must not contain a query or custom port");
  const subdirFromHash = url.hash.slice(1);
  url.hash = "";
  let path = url.pathname.replace(/\/$/, "");
  let ref: string | undefined;
  const at = path.indexOf("@");
  if (at >= 0) {
    ref = path.slice(at + 1);
    path = path.slice(0, at);
  }
  let subdir = subdirFromHash || undefined;
  const tree = /^\/([^/]+)\/([^/]+)\/tree\/([^/]+)(?:\/(.+))?$/.exec(path);
  if (url.hostname === "github.com" && tree) {
    path = `/${tree[1]}/${tree[2]}`;
    ref ??= tree[3];
    subdir ??= tree[4];
  }
  path = path.replace(/\.git$/, "");
  if (
    !/^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(path) ||
    path.split("/").some((p) => p === "." || p === "..")
  ) {
    throw new Error("Plugin source must identify an owner and repository");
  }
  validatePluginLocation(ref, subdir);
  url.pathname = url.hostname === "github.com" ? path.toLowerCase() : path;
  return { gitUrl: url.toString().replace(/\/$/, ""), ref, subdir };
}

/**
 * Anonymous calls to the GitHub API share a small hourly quota per address, so an operator can
 * set a token for them. It goes to that API only, and the fetch drops it on a redirect elsewhere.
 */
export function pluginSourceHeaders(
  url: string,
  token = process.env.PLUGIN_GITHUB_TOKEN?.trim(),
): Record<string, string> | undefined {
  return token && new URL(url).origin === "https://api.github.com"
    ? { authorization: `Bearer ${token}` }
    : undefined;
}
