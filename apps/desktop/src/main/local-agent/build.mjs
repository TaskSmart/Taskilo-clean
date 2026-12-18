import { copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const desktopRoot = fileURLToPath(new URL("../../../", import.meta.url));
// Electron must not depend on TypeScript stripping inside packaged node_modules.
// Main-process consumers import this single host entry; all shared schemas are bundled.
await build({
  absWorkingDir: desktopRoot,
  entryPoints: ["src/main/local-agent/index.ts"],
  outfile: "dist/local-agent/index.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  legalComments: "eof",
});
const require = createRequire(import.meta.url);
const contractsRequire = createRequire(require.resolve("@rakazo/contracts/local-agent"));
const zodRoot = path.dirname(contractsRequire.resolve("zod/package.json"));
await copyFile(
  path.join(zodRoot, "LICENSE"),
  path.join(desktopRoot, "dist/local-agent/ZOD-LICENSE.txt"),
);
await copyFile(
  path.join(desktopRoot, "src/main/local-agent/claude-approval-mcp.cjs"),
  path.join(desktopRoot, "dist/local-agent/claude-approval-mcp.cjs"),
);
