import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = new URL("../../../", import.meta.url);
const path = (name: string) => fileURLToPath(new URL(name, root));
const lockupSource = path("packages/brand/assets/logos/taskilo-echo-lockup.svg");

// Native launcher layers use a transparent mark because the platform supplies the tile.
const lockupSvg = await readFile(lockupSource);
const marketingMark = await readFile(path("packages/brand/assets/logos/taskilo-echo.svg"));
// The canonical SVG already includes breathing room. Share the larger layer
// across launcher tiles so the black background does not add a second inset.
const launcherMark = await sharp(marketingMark, { density: 384 }).resize(896, 896).png().toBuffer();
const launcherInset = 64;
const launcherLayer = { input: launcherMark, top: launcherInset, left: launcherInset };

const iconBackground = "#0B0C0E";
const launcherBackground = await sharp({
  create: { width: 1024, height: 1024, channels: 4, background: iconBackground },
})
  .png()
  .toBuffer();

// App stores and mobile launchers apply their own mask. Keep the background
// full-bleed and place the canonical SVG mark directly on it, without an inset
// white tile that would create a second square inside the platform icon.
const appIcon = await sharp(launcherBackground).composite([launcherLayer]).png().toBuffer();

// Icon Composer supplies the Apple background and mask. Its layer must remain
// transparent or the source bitmap becomes a visible square inside the icon.
const appleIconLayer = await sharp({
  create: { width: 1024, height: 1024, channels: 4, background: "transparent" },
})
  .composite([launcherLayer])
  .png()
  .toBuffer();

async function png(input: Buffer, name: string, size: number) {
  await sharp(input).resize(size, size).png().toFile(path(name));
}

// PNG frames in ICO are supported by modern Windows and browser favicon loaders.
async function ico(input: Buffer, name: string, sizes: number[]) {
  const frames = await Promise.all(sizes.map((size) => sharp(input).resize(size).png().toBuffer()));
  const header = Buffer.alloc(6 + frames.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const size = sizes[index] ?? 0;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  await writeFile(path(name), Buffer.concat([header, ...frames]));
}

async function exportDesktopIcons() {
  const transparentCanvas = {
    width: 1024,
    height: 1024,
    channels: 4 as const,
    background: "transparent",
  };
  // Unpackaged Electron windows need the outer silhouette and Dock margin in the PNG itself.
  const background = Buffer.from(
    `<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg"><rect x="72" y="72" width="880" height="880" rx="205" fill="${iconBackground}"/></svg>`,
  );
  const desktopIcon = await sharp({ create: transparentCanvas })
    .composite([{ input: background, top: 0, left: 0 }, launcherLayer])
    .png()
    .toBuffer();
  const appleIconDir = "apps/desktop/assets/Taskilo.icon";
  await mkdir(path(`${appleIconDir}/Assets`), { recursive: true });
  await Promise.all([
    writeFile(path("apps/desktop/src/taskilo-mark.svg"), marketingMark),
    png(desktopIcon, "apps/desktop/assets/icon.png", 1024),
    png(desktopIcon, "apps/desktop/assets/icon-macos.png", 1024),
    ico(desktopIcon, "apps/desktop/assets/icon.ico", [16, 32, 48, 64, 128, 256]),
    writeFile(path(`${appleIconDir}/Assets/taskilo-mark.png`), appleIconLayer),
    writeFile(
      path(`${appleIconDir}/icon.json`),
      await readFile(path("packages/ui-tokens/assets/Taskilo.icon/icon.json")),
    ),
  ]);
}

if (process.argv.includes("--desktop-only")) {
  await exportDesktopIcons();
  process.exit(0);
}

for (const app of ["web", "www"]) {
  const publicDir = `apps/${app}/public`;
  await png(marketingMark, `${publicDir}/favicon-16x16.png`, 16);
  await png(marketingMark, `${publicDir}/favicon-32x32.png`, 32);
  await png(marketingMark, `${publicDir}/favicon.png`, 128);
  await ico(marketingMark, `${publicDir}/favicon.ico`, [16, 32, 48]);
  await png(marketingMark, `${publicDir}/apple-touch-icon.png`, 180);
  await png(marketingMark, `${publicDir}/icon-192.png`, 192);
  await png(marketingMark, `${publicDir}/icon-512.png`, 512);
}
await writeFile(path("apps/web/public/favicon.svg"), marketingMark);
await mkdir(path("apps/www/public/brand"), { recursive: true });
await writeFile(path("apps/www/public/brand/taskilo-mark.svg"), marketingMark);
await png(marketingMark, "apps/www/public/brand/taskilo-mark.png", 256);
if (process.argv.includes("--website-only")) process.exit(0);

await writeFile(path("apps/www/public/brand/taskilo-lockup.svg"), lockupSvg);
await png(appIcon, "apps/mobile/assets/taskilo-mark.png", 512);
await png(
  marketingMark,
  "apps/mobile/ios-widgets/Assets.xcassets/AppMark.imageset/app-mark.png",
  180,
);
await png(appIcon, "apps/mobile/assets/favicon.png", 128);
await png(appIcon, "apps/mobile/assets/icon.png", 1024);
await exportDesktopIcons();
await png(appleIconLayer, "packages/ui-tokens/assets/Taskilo.icon/Assets/taskilo-mark.png", 1024);

// Android crops and animates this layer. Keep all visible artwork inside its
// central 66% safe region, while avoiding the old double padding.
const adaptiveMark = await sharp(marketingMark, { density: 384 }).resize(736, 736).png().toBuffer();
const adaptiveForeground = await sharp({
  create: { width: 1024, height: 1024, channels: 4, background: "transparent" },
})
  .composite([{ input: adaptiveMark, top: 144, left: 144 }])
  .png()
  .toBuffer();
await png(adaptiveForeground, "apps/mobile/assets/adaptive-icon.png", 1024);
await png(launcherBackground, "apps/mobile/assets/icon-backdrop.png", 1024);
await png(launcherBackground, "apps/mobile/assets/icon-background.png", 1024);

// Keep the splash's existing transparent padding so its visual size stays stable.
await sharp(marketingMark, { density: 384 })
  .resize(560, 560)
  .extend({ top: 232, bottom: 232, left: 232, right: 232, background: "transparent" })
  .png()
  .toFile(path("apps/mobile/assets/splash-icon.png"));

// Android themed and notification icons must be white alpha silhouettes.
const adaptiveAlpha = await sharp(adaptiveForeground).extractChannel("alpha").toBuffer();
const adaptiveMonochrome = await sharp({
  create: { width: 1024, height: 1024, channels: 3, background: "white" },
})
  .joinChannel(adaptiveAlpha)
  .png()
  .toBuffer();
await writeFile(path("apps/mobile/assets/monochrome-icon.png"), adaptiveMonochrome);
const notificationAlpha = await sharp(marketingMark, { density: 384 })
  .resize(640, 640)
  .extend({ top: 192, bottom: 192, left: 192, right: 192, background: "transparent" })
  .extractChannel("alpha")
  .toBuffer();
const silhouette = await sharp(notificationAlpha).resize(72, 72).toBuffer();
const notificationIcon = await sharp({
  create: { width: 72, height: 72, channels: 3, background: "white" },
})
  .joinChannel(silhouette)
  .png()
  .toBuffer();
await writeFile(path("apps/mobile/assets/notification-icon.png"), notificationIcon);

// Keep checked-in native projects in sync too. Local Xcode and Gradle builds
// use these files directly and do not necessarily run Expo prebuild first.
await mkdir(path("apps/mobile/ios/Taskilo/Taskilo.icon/Assets"), { recursive: true });
await writeFile(
  path("apps/mobile/ios/Taskilo/Taskilo.icon/Assets/taskilo-mark.png"),
  appleIconLayer,
);

const androidDensities = [
  ["mdpi", 48, 108, 24],
  ["hdpi", 72, 162, 36],
  ["xhdpi", 96, 216, 48],
  ["xxhdpi", 144, 324, 72],
  ["xxxhdpi", 192, 432, 96],
] as const;
for (const [density, legacySize, adaptiveSize, notificationSize] of androidDensities) {
  const mipmapDir = `apps/mobile/android/app/src/main/res/mipmap-${density}`;
  const drawableDir = `apps/mobile/android/app/src/main/res/drawable-${density}`;
  await png(appIcon, `${mipmapDir}/ic_launcher.webp`, legacySize);
  await png(appIcon, `${mipmapDir}/ic_launcher_round.webp`, legacySize);
  await png(adaptiveForeground, `${mipmapDir}/ic_launcher_foreground.webp`, adaptiveSize);
  await png(adaptiveMonochrome, `${mipmapDir}/ic_launcher_monochrome.webp`, adaptiveSize);
  await png(launcherBackground, `${mipmapDir}/ic_launcher_background.webp`, adaptiveSize);
  await png(notificationIcon, `${drawableDir}/notification_icon.png`, notificationSize);
}

const splashSizes = [
  ["apps/mobile/ios/Taskilo/Images.xcassets/SplashScreenLogo.imageset/image.png", 100],
  ["apps/mobile/ios/Taskilo/Images.xcassets/SplashScreenLogo.imageset/image@2x.png", 200],
  ["apps/mobile/ios/Taskilo/Images.xcassets/SplashScreenLogo.imageset/image@3x.png", 300],
  ["apps/mobile/android/app/src/main/res/drawable-mdpi/splashscreen_logo.png", 72],
  ["apps/mobile/android/app/src/main/res/drawable-hdpi/splashscreen_logo.png", 108],
  ["apps/mobile/android/app/src/main/res/drawable-xhdpi/splashscreen_logo.png", 144],
  ["apps/mobile/android/app/src/main/res/drawable-xxhdpi/splashscreen_logo.png", 216],
  ["apps/mobile/android/app/src/main/res/drawable-xxxhdpi/splashscreen_logo.png", 288],
] as const;
for (const [name, size] of splashSizes) {
  await sharp(marketingMark, { density: 384 }).resize(size, size).png().toFile(path(name));
}
