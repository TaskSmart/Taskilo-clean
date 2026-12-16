# Desktop icons

The desktop icons use the same [Taskilo mark](../../../packages/brand/assets/logos/taskilo-echo.svg)
as the website and web app.

Mac packaging requires Xcode 26 or newer. Electron builder compiles `Taskilo.icon`
into `Assets.car` for Tahoe and generates `icon.icns` for older macOS versions.
`icon-macos.png` is the matching development export with Dock margins.

`icon.png` and `icon.ico` are matching exports for Linux and Windows.
Refresh the desktop assets with `pnpm --filter @rakazo/ui-tokens export:brand --desktop-only`.
