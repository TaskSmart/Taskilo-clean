import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const vectorRoot = join(packageRoot, "assets", "companions", "dojo", "vector");
const exportRoot = join(packageRoot, "assets", "companions", "dojo", "exports");
const companions = ["kilo", "sora", "miko", "nori"];
const themes = ["light", "dark"];
const states = ["idle", "working", "listening", "speaking", "celebrating"];

function cssVariables(source, selector) {
  const body = source.match(new RegExp(`\\.${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
  return Object.fromEntries(
    [...body.matchAll(/--([a-z-]+)\s*:\s*([^;]+);?/g)].map((match) => [match[1], match[2].trim()]),
  );
}

function resolveVariables(source, theme) {
  const values = {
    ...cssVariables(source, "taskilo-dojo"),
    ...(theme === "dark" ? cssVariables(source, "theme-dark") : {}),
  };
  return source.replace(/var\(--([a-z-]+)\)/g, (_, name) => values[name] ?? "transparent");
}

for (const companion of companions) {
  const source = await readFile(join(vectorRoot, `${companion}.svg`), "utf8");
  for (const theme of themes) {
    for (const state of states) {
      const svg = resolveVariables(
        source.replace(
          /class="taskilo-dojo theme-(?:light|dark) state-[a-z]+"/,
          `class="taskilo-dojo theme-${theme} state-${state}"`,
        ),
        theme,
      );
      const destination = join(exportRoot, theme, state);
      await mkdir(destination, { recursive: true });
      const rendered = sharp(Buffer.from(svg)).resize(512, 512, { fit: "contain" });
      await Promise.all([
        rendered
          .clone()
          .png()
          .toFile(join(destination, `${companion}.png`)),
        rendered
          .clone()
          .webp({ quality: 92 })
          .toFile(join(destination, `${companion}.webp`)),
      ]);
    }
  }
}

const manifest = {
  version: 1,
  source: "vector/*.svg",
  size: 512,
  companions,
  themes,
  states,
};
await writeFile(join(exportRoot, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(
  `Exported ${companions.length * themes.length * states.length * 2} Taskilo Dojo assets to ${basename(exportRoot)}/`,
);
