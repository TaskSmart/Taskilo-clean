import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
await mkdir(`${root}/dist/native`, { recursive: true });
await build({
  absWorkingDir: root,
  entryPoints: ["native/runtime.ts"],
  outfile: "dist/native/runtime.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  define: { "import.meta.url": "__taskiloModuleUrl" },
  banner: {
    js: 'const __taskiloModuleUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  legalComments: "eof",
});
// Load the actual packaged format; compilation alone misses native import failures.
const { createRequire } = await import("node:module");
const runtime = createRequire(import.meta.url)(`${root}/dist/native/runtime.cjs`);
if (
  typeof runtime.startDesktopBridge !== "function" ||
  typeof runtime.MacDesktopDriver !== "function" ||
  typeof runtime.startUserDeviceClient !== "function" ||
  typeof runtime.createUserComputerExecutor !== "function"
)
  throw new Error("Native desktop runtime exports are missing");
if (process.platform === "darwin") {
  const outputs = [];
  const cache = await mkdtemp(path.join(tmpdir(), "taskilo-swift-"));
  try {
    for (const architecture of ["arm64", "x86_64"]) {
      const output = `${root}/dist/native/taskilo-computer-${architecture}`;
      execFileSync(
        "xcrun",
        [
          "swiftc",
          "-parse-as-library",
          "-O",
          "-module-cache-path",
          cache,
          "-target",
          `${architecture}-apple-macos14.0`,
          `${root}/native/TaskiloComputer.swift`,
          "-o",
          output,
        ],
        { stdio: "inherit" },
      );
      outputs.push(output);
    }
    execFileSync(
      "xcrun",
      ["lipo", "-create", ...outputs, "-output", `${root}/dist/native/taskilo-computer`],
      { stdio: "inherit" },
    );
    for (const architecture of ["arm64", "x86_64"])
      execFileSync(
        "xcrun",
        ["lipo", `${root}/dist/native/taskilo-computer`, "-verify_arch", architecture],
        { stdio: "inherit" },
      );
  } finally {
    for (const output of outputs) await rm(output, { force: true });
    await rm(cache, { recursive: true, force: true });
  }
}
