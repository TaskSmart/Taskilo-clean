# App icon source

`Taskilo.icon` is the Apple icon source for iOS. Open it in Apple's
Icon Composer with Xcode 26 or newer. Its transparent generated layer uses the green
Taskilo mark from the website, with the dark background and platform mask supplied
by Icon Composer.

Expo copies this source into the iOS project. The [desktop icon](../../../apps/desktop/assets/README.md)
uses the same mark as the website.

The [flat speech bubble](../../brand/assets/logos/taskilo-echo.svg) supplies the standard icon across platforms.

- `apps/mobile/assets/icon.png`: opaque 1024-pixel square for the generic/legacy icon,
  with no rounded mask or Dock margins.
- `apps/mobile/assets/adaptive-icon.png` centers the green bubble inside the Android
  launcher's safe area on a transparent 1024-pixel foreground.
- `apps/mobile/assets/icon-background.png`: opaque Android background using the
  shared dark background token.
- `apps/mobile/assets/monochrome-icon.png` supplies the bubble silhouette for themed launchers.

Refresh platform exports after changing the source. Android supplies its own mask;
never bake Mac corners, a rim, or an outer shadow into adaptive layers.

Run `pnpm --filter @rakazo/ui-tokens export:brand` to refresh the web and marketing
favicons, install icons, marketing mark, desktop launcher icons, mobile splash,
and mobile web favicon. The mobile splash keeps its transparent padding.
The notification export uses a monochrome silhouette. Apple Icon Composer and Android launcher exports remain separate
because their system masks and safe areas differ.

After exporting, run `pnpm exec tsx apps/www/src/marketing/scripts/render-og.mjs` to refresh the
marketing page social cards; set `CHROME_PATH` to a headless Chrome executable when
it is not available at the script's default location.

## Alternate app icons

`app-icons/` holds the 512-pixel opaque squares people can pick as the app's icon in settings,
named by their id in `APP_ICONS` (`packages/contracts/src/clients/app-icons.ts`). The default is
the primary icon above. Run `pnpm --filter @rakazo/ui-tokens export:app-icons` after adding or
changing one: it writes the desktop Dock and taskbar files, the 180-pixel mobile images the iOS
build resizes into its alternate icon sets, and the web picker thumbnails.

## Animated vector avatars

The [Echo artwork](../../core/src/avatars/echo-art.ts) defines the bubble and its accessories.
[Taskilo bot artwork](../../core/src/avatars/taskilo-bot-avatar.ts) supplies the flat fill,
3D shading and expressions to both web and native renderers. Classic avatars retain their
saved identifiers. The standard app icon always uses the flat mark.
