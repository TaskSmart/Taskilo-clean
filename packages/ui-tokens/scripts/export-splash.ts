import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  launchEyeColor,
  launchEyesViewBox,
  taskiloEyesPath,
} from "../../brand/src/taskilo-mark.ts";

const mobile = fileURLToPath(new URL("../../../apps/mobile/", import.meta.url));

export async function exportSplash() {
  const config = JSON.parse(await readFile(`${mobile}app.json`, "utf8"));
  const [, splash] = config.expo.plugins.find(
    (entry: unknown) => Array.isArray(entry) && entry[0] === "expo-splash-screen",
  );
  const ios = `${mobile}ios/Taskilo/Images.xcassets/SplashScreenLogo.imageset`;
  await mkdir(ios, { recursive: true });
  const images = [];
  for (const appearance of ["light", "dark"] as const) {
    const dark = appearance === "dark";
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${launchEyesViewBox}"><path fill="${launchEyeColor[appearance]}" d="${taskiloEyesPath()}"/></svg>`,
    );
    const eyes = (size: number) => sharp(svg, { density: 2048 }).resize(size, size).png();
    await eyes(1024).toFile(mobile + (dark ? splash.dark.image : splash.image));
    for (const scale of [1, 2, 3]) {
      const filename = `${dark ? "dark_" : ""}image${scale === 1 ? "" : `@${scale}x`}.png`;
      await eyes(splash.imageWidth * scale).toFile(`${ios}/${filename}`);
      images.push({
        idiom: "universal",
        filename,
        scale: `${scale}x`,
        ...(dark ? { appearances: [{ appearance: "luminosity", value: "dark" }] } : {}),
      });
    }
    // Android masks a 288 dp canvas. Keep the complete eyes inside its safe zone.
    for (const [density, scale] of Object.entries({
      mdpi: 1,
      hdpi: 1.5,
      xhdpi: 2,
      xxhdpi: 3,
      xxxhdpi: 4,
    })) {
      const dir = `${mobile}android/app/src/main/res/drawable${dark ? "-night" : ""}-${density}`;
      await mkdir(dir, { recursive: true });
      const size = splash.android.imageWidth * scale;
      const inset = (288 * scale - size) / 2;
      await eyes(size)
        .extend({ top: inset, bottom: inset, left: inset, right: inset, background: "transparent" })
        .toFile(`${dir}/splashscreen_logo.png`);
    }
  }
  await writeFile(
    `${ios}/Contents.json`,
    JSON.stringify({ images, info: { version: 1, author: "expo" } }, null, 2),
  );
}
