import { execFileSync } from "node:child_process";
import { build } from "esbuild";

await build({
  entryPoints: ["src/main/main.ts"],
  outfile: "dist/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // Electron reads UTF-8 directly. Escaping every localized label inflates the startup bundle.
  charset: "utf8",
  sourcemap: true,
  banner: {
    js: 'import { createRequire as createBundleRequire } from "node:module"; const require = createBundleRequire(import.meta.url);',
  },
  external: ["electron", "electron-updater", "koffi", "@sentry/electron"],
  // Only the release workflow's builds report errors; local and agent builds never do.
  define: {
    "process.env.RAKAZO_DESKTOP_RELEASE": JSON.stringify(process.env.RAKAZO_DESKTOP_RELEASE ?? ""),
    // Self-hosted builds associated with their own passkey domain (see src/main/auth/passkeys.ts).
    "process.env.TASKILO_PASSKEY_RP_ID": JSON.stringify(process.env.TASKILO_PASSKEY_RP_ID ?? ""),
  },
});

execFileSync(process.execPath, ["--check", "dist/main.js"], { stdio: "inherit" });

// The entry Electron starts: turns on the compile cache, then loads the bundle above.
await build({
  entryPoints: ["src/main/launch.ts"],
  outfile: "dist/launch.js",
  platform: "node",
  format: "esm",
  target: "node24",
});
