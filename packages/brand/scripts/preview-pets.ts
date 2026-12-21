import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { TASKILO_COMPANIONS } from "../src/index.js";
import { taskiloPetSvg } from "../src/pets.js";

const destination = process.argv[2];
if (!destination) throw new Error("Provide a destination directory for generated mascot previews.");
const output = resolve(destination);
await mkdir(output, { recursive: true });

const roles = [
  ["ember", "Sales Outbound"],
  ["bleuy", "Inbox Manager"],
  ["ripple", "Talent Scout"],
  ["sunny", "Expense Manager"],
  ["oyama", "Coding Agent"],
  ["mochi", "Account Manager"],
  ["luna", "Paid Media"],
  ["forti", "Chief of Staff"],
] as const;

for (const { id } of TASKILO_COMPANIONS) {
  const svg = taskiloPetSvg(id);
  await writeFile(join(output, `${id}.svg`), svg);
}

const rows = ["light", "dark"].map((theme, row) => {
  const dark = theme === "dark";
  const cards = roles.map(([id, name], column) => {
    const x = 30 + column * 180;
    const y = 94 + row * 334;
    const avatar = taskiloPetSvg(id, {}, `${theme}-${id}`).replace(
      '<svg xmlns="http://www.w3.org/2000/svg"',
      `<svg x="${x + 16}" y="${y + 18}" width="140" height="140"`,
    );
    return `<rect x="${x}" y="${y}" width="168" height="220" rx="22" fill="${dark ? "#171B26" : "#FFFFFF"}" stroke="${dark ? "#303749" : "#E4E8F0"}"/>
      ${avatar}<text x="${x + 84}" y="${y + 188}" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="600" fill="${dark ? "#FFFFFF" : "#202735"}">${name}</text>`;
  });
  return `<rect y="${row * 334}" width="1500" height="374" fill="${dark ? "#0C1018" : "#F5F7FC"}"/>
    <text x="30" y="${row * 334 + 53}" font-family="sans-serif" font-size="23" font-weight="600" fill="${dark ? "#FFFFFF" : "#202735"}">${row ? "Dark surfaces" : "Taskilo · Design H · Shared 3D-style mascots"}</text>${cards.join("")}`;
});
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="708" viewBox="0 0 1500 708">${rows.join("")}</svg>`;
await writeFile(join(output, "design-h-preview.svg"), sheet);
await sharp(Buffer.from(sheet)).png().toFile(join(output, "design-h-preview.png"));
console.log(`Exported ${TASKILO_COMPANIONS.length} layered SVGs and light/dark preview sheets.`);
