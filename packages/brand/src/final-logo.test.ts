import { readFileSync } from "node:fs";
import path from "node:path";
import { TASKILO_BOT_GREEN } from "@rakazo/core";
import {
  launchEyeColor,
  launchEyesViewBox,
  taskiloEyesPath,
  taskiloMarkPath,
} from "@rakazo/ui-tokens/taskilo-mark";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("final Taskilo logo", () => {
  it("keeps the welcome eyes aligned with the official mark", () => {
    expect(read("packages/brand/assets/logos/taskilo-echo.svg")).toContain(
      ` d="${taskiloMarkPath()}"`,
    );
  });

  it("preserves the legacy blue robot artwork", () => {
    const mark = read("packages/brand/assets/logos/taskilo-mark.svg");
    const lockup = read("packages/brand/assets/logos/taskilo-lockup.svg");
    expect(mark).toContain("#2563EB");
    expect(mark).toContain("#14B8A6");
    expect(mark).toContain("white letter T");
    expect(lockup).toContain(">TASKILO</text>");
  });

  it("exports the launcher assets and uses the green mark on the marketing site", async () => {
    const exporter = read("packages/ui-tokens/scripts/export-brand.ts");
    expect(exporter).toContain('for (const app of ["web", "www"])');
    expect(exporter).toContain(`const publicDir = \`apps/\${app}/public\``);
    for (const target of [
      "apps/desktop/assets/icon.png",
      "apps/desktop/assets/icon.ico",
      "apps/mobile/assets/icon.png",
      "apps/mobile/assets/adaptive-icon.png",
      "await exportSplash()",
      "apps/mobile/assets/taskilo-mark.png",
      "apps/mobile/ios/Taskilo/Taskilo.icon/Assets/taskilo-mark.png",
      `\`\${mipmapDir}/ic_launcher.webp\``,
      "packages/ui-tokens/assets/Taskilo.icon/Assets/taskilo-mark.png",
    ]) {
      expect(exporter).toContain(target);
    }
    const marketingMark = path.join(root, "packages/brand/assets/logos/taskilo-echo.svg");
    const logo = path.join(root, "apps/www/public/brand/taskilo-mark.png");
    const siteIcon = path.join(root, "apps/www/public/icon-512.png");
    expect(read("apps/www/src/components/Logo.astro")).toContain('src="/brand/taskilo-mark.svg"');
    expect(read("apps/www/public/brand/taskilo-mark.svg")).toBe(
      readFileSync(marketingMark, "utf8"),
    );
    expect(await sharp(logo).raw().toBuffer()).toEqual(
      await sharp(marketingMark).resize(256, 256).raw().toBuffer(),
    );
    expect(await sharp(siteIcon).raw().toBuffer()).toEqual(
      await sharp(marketingMark).resize(512, 512).raw().toBuffer(),
    );
  });

  it("uses the same Taskilo mark in desktop setup and web sign-in", () => {
    expect(read("apps/desktop/src/setup-renderer/setup.html")).toContain(
      'src="../../../../packages/brand/assets/logos/taskilo-echo.svg"',
    );
    expect(read("packages/ui-web/src/taskilo-companion.tsx")).toContain("/logos/taskilo-echo.svg");
    expect(read("apps/web/src/pages/auth/Auth.tsx")).toContain("src={TASKILO_MARK_URL}");
  });

  it("renders the website mark on both Apple launcher layers", async () => {
    const source = "packages/brand/assets/logos/taskilo-echo.svg";
    expect(read("apps/desktop/src/taskilo-mark.svg")).toBe(read(source));
    const mark = await sharp(path.join(root, source), { density: 384 })
      .resize(896, 896)
      .png()
      .toBuffer();
    const renderedMark = await sharp({
      create: { width: 1024, height: 1024, channels: 4, background: "transparent" },
    })
      .composite([{ input: mark, top: 64, left: 64 }])
      .raw()
      .toBuffer();
    for (const file of [
      "apps/desktop/assets/Taskilo.icon/Assets/taskilo-mark.png",
      "packages/ui-tokens/assets/Taskilo.icon/Assets/taskilo-mark.png",
    ]) {
      expect((await sharp(path.join(root, file)).raw().toBuffer()).equals(renderedMark)).toBe(true);
    }
  });

  it("fills the Android launcher tile without clipping the logo", async () => {
    const { data, info } = await sharp(path.join(root, "apps/mobile/assets/icon.png"))
      .resize(1024, 1024)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([1024, 1024]);
    let left = info.width;
    let right = 0;
    let top = info.height;
    let bottom = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const offset = (y * info.width + x) * info.channels;
        // Green mark against the neutral tile.
        if (data[offset + 3]! > 128 && data[offset + 1]! - data[offset]! > 50) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
    }
    expect(right - left).toBeGreaterThan(650);
    expect(bottom - top).toBeGreaterThan(750);
    expect(left).toBeGreaterThan(96);
    expect(right).toBeLessThan(928);
    expect(top).toBeGreaterThan(96);
    expect(bottom).toBeLessThan(928);
    expect(data[3]).toBe(255);
  });

  it("keeps the iOS launcher layer in sync with its native project", () => {
    const exporter = read("packages/ui-tokens/scripts/export-brand.ts");
    expect(exporter).toContain(
      'await png(appleIconLayer, "packages/ui-tokens/assets/Taskilo.icon/Assets/taskilo-mark.png", 1024)',
    );
    expect(exporter).toContain(
      'path("apps/mobile/ios/Taskilo/Taskilo.icon/Assets/taskilo-mark.png"),\n  appleIconLayer,',
    );
  });

  it("opens with the full green face and the same eyes as the animated welcome screen", async () => {
    const [, splash] = JSON.parse(read("apps/mobile/app.json")).expo.plugins.find(
      (entry: unknown) => Array.isArray(entry) && entry[0] === "expo-splash-screen",
    );
    for (const theme of ["light", "dark"] as const) {
      const config = theme === "dark" ? splash.dark : splash;
      expect(config.backgroundColor).toBe(TASKILO_BOT_GREEN);
      const expected = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${launchEyesViewBox}"><path fill="${launchEyeColor[theme]}" d="${taskiloEyesPath()}"/></svg>`,
      );
      const image = sharp(path.join(root, "apps/mobile", config.image));
      expect(
        (await image.raw().toBuffer()).equals(
          await sharp(expected, { density: 2048 }).resize(1024, 1024).raw().toBuffer(),
        ),
      ).toBe(true);
    }
  });

  it("keeps the enlarged Android foreground inside the adaptive mask safe area", async () => {
    const { data, info } = await sharp(path.join(root, "apps/mobile/assets/adaptive-icon.png"))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const inset = Math.floor(info.width / 6);
    let opaquePixels = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * info.channels + 3]! <= 128) continue;
        opaquePixels++;
        if (x < inset || x >= info.width - inset || y < inset || y >= info.height - inset) {
          throw new Error(`Android launcher artwork falls outside its safe area at ${x},${y}`);
        }
      }
    }
    expect(opaquePixels).toBeGreaterThan(225_000);
  });

  it("uses the same Echo portraits in the roster and the demo", () => {
    const roster = read("apps/www/src/components/RosterBotAvatar.astro");
    const demo = read("apps/www/src/components/LandingBotAvatar.tsx");
    expect(roster).toContain("<LandingBotAvatar botId={slug}");
    expect(demo).toContain("/brand/echo/");
    for (const role of [
      "sales-outbound",
      "inbox-manager",
      "talent-scout",
      "expense-manager",
      "coding-agent",
      "account-manager",
      "paid-media",
      "chief-of-staff",
    ]) {
      expect(demo).toContain(role);
      expect(read(`apps/www/public/brand/echo/${role}.svg`)).toContain('id="bot-body"');
    }
  });
});
