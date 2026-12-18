/** Only link to the repository host accepted by plugin imports. */
export function pluginSourceLink(source: string, sha?: string): string {
  const [base, subdir] = source.split("#");
  const fallback = "https://github.com";
  const repo = base?.replace(/@[a-f0-9]{40}$/, "");
  if (!repo || !URL.canParse(repo)) return fallback;
  const url = new URL(repo);
  if (url.origin !== fallback || url.username || url.password) return fallback;
  const root = fallback + url.pathname;
  if (!sha && !subdir) return root;
  const path = subdir ? `/${subdir.split("/").map(encodeURIComponent).join("/")}` : "";
  return `${root}/tree/${encodeURIComponent(sha ?? "HEAD")}${path}`;
}
