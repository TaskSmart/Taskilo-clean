import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Release-artifact check, not a source snapshot: verify every rendered page.
const root = fileURLToPath(new URL("../dist/", import.meta.url));
let pages = 0;
let scripts = 0;
const errors = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { walk(file); continue; }
    if (!file.endsWith(".html")) continue;
    pages++;
    const html = readFileSync(file, "utf8");
    const policy = html.match(/<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]+)"/i);
    const name = path.relative(root, file);
    if (!policy || /script-src[^;]*'(?:unsafe-inline|unsafe-eval)'/.test(policy[1])) {
      errors.push(`${name}: missing or unsafe script policy`);
      continue;
    }
    for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/type="application\//.test(match[1])) continue;
      if (match.index < policy.index) errors.push(`${name}: script precedes policy`);
      if (/\bsrc=/.test(match[1]) || !match[2]) continue;
      scripts++;
      const hash = createHash("sha256").update(match[2]).digest("base64");
      if (!policy[1].includes(`'sha256-${hash}'`)) errors.push(`${name}: unapproved inline script`);
    }
  }
}
walk(root);
if (!pages) errors.push("No HTML release artifacts found");
console.log(JSON.stringify({ pages, scripts, errors }));
process.exitCode = errors.length ? 1 : 0;
