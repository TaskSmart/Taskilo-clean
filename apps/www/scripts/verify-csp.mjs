import { parse } from "parse5";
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
    const document = parse(html, { sourceCodeLocationInfo: true });
    const name = path.relative(root, file);
    const elements = [];
    function collect(node) {
      if (node.tagName === "script" || node.tagName === "meta") elements.push(node);
      for (const child of node.childNodes ?? []) collect(child);
    }
    collect(document);
    const attribute = (node, key) => node.attrs.find(({ name }) => name === key)?.value;
    const meta = elements.find((node) => node.tagName === "meta" &&
      node.parentNode?.tagName === "head" &&
      attribute(node, "http-equiv")?.toLowerCase() === "content-security-policy");
    const policy = meta && attribute(meta, "content");
    const sources = policy?.split(";").map((directive) => directive.trim().split(/\s+/))
      .find(([directive]) => directive.toLowerCase() === "script-src");
    if (!sources || sources.some((source) => /^(?:'unsafe-inline'|'unsafe-eval')$/i.test(source))) {
      errors.push(`${name}: missing or unsafe script policy`);
      continue;
    }
    for (const node of elements) {
      if (node.tagName !== "script") continue;
      const type = attribute(node, "type")?.trim().toLowerCase();
      if (type === "application/json" || type === "application/ld+json") continue;
      if (node.sourceCodeLocation.startOffset < meta.sourceCodeLocation.startOffset) {
        errors.push(`${name}: script precedes policy`);
      }
      const body = node.childNodes.map((text) => text.value).join("");
      if (attribute(node, "src") !== undefined || !body) continue;
      scripts++;
      const hash = createHash("sha256").update(body).digest("base64");
      if (!sources.includes(`'sha256-${hash}'`)) errors.push(`${name}: unapproved inline script`);
    }
  }
}
walk(root);
if (!pages) errors.push("No HTML release artifacts found");
console.log(JSON.stringify({ pages, scripts, errors }));
process.exitCode = errors.length ? 1 : 0;
