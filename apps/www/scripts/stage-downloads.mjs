import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const websiteRoot = resolve(scriptDir, "..");
const repositoryRoot = resolve(websiteRoot, "../..");
const outputDir = join(websiteRoot, "public", "downloads");
const desktopOut = resolve(repositoryRoot, "apps", "desktop", "out");
const extraSources = process.argv.slice(2).map((source) => resolve(source));

const expected = [
  "Taskilo-mac-universal.dmg",
  "Taskilo-windows-x64.exe",
  "Taskilo-linux-x64.AppImage",
  "taskilo.apk",
];

const sourceDirectories = [desktopOut, ...extraSources].filter(existsSync);
mkdirSync(outputDir, { recursive: true });

const staged = [];
for (const filename of expected) {
  const source = sourceDirectories
    .map((directory) => join(directory, filename))
    .find(existsSync);
  if (!source) continue;
  copyFileSync(source, join(outputDir, filename));
  staged.push(filename);
}

const hashFile = (path) =>
  new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", rejectHash)
      .on("end", () => resolveHash(hash.digest("hex")));
  });

const checksums = [];
for (const filename of staged) {
  const path = join(outputDir, filename);
  checksums.push({
    filename,
    bytes: statSync(path).size,
    sha256: await hashFile(path),
  });
}

const manifest = {
  generatedAt: new Date().toISOString(),
  channel: "local-preview",
  files: checksums,
};
writeFileSync(join(outputDir, "release-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(
  join(outputDir, "SHA256SUMS"),
  checksums.map(({ filename, sha256 }) => `${sha256}  ${filename}`).join("\n") +
    (checksums.length ? "\n" : ""),
);

const found = sourceDirectories.flatMap((directory) =>
  readdirSync(directory)
    .filter((entry) => /\.(?:dmg|exe|AppImage|apk)$/i.test(entry))
    .map((entry) => basename(entry)),
);

console.log(`Staged ${staged.length} Taskilo installer(s) in ${outputDir}.`);
if (staged.length) console.log(staged.map((filename) => `- ${filename}`).join("\n"));
if (!staged.length && found.length) {
  console.log("Installer files were found, but their names do not match the stable download contract:");
  console.log(found.map((filename) => `- ${filename}`).join("\n"));
}
