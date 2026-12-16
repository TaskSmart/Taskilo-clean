import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Match Taskilo's existing native computer helper minimum; never launch a recognizer at build time.
if (process.platform !== "darwin") process.exit(0);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "native", "speech");
const out = path.join(root, "build", "speech");
const helper = path.join(out, "taskilo-speech");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const cache = await mkdtemp(path.join(tmpdir(), "taskilo-speech-swift-"));
const slices = [];
try {
  for (const arch of ["arm64", "x86_64"]) {
    const slice = path.join(out, `taskilo-speech-${arch}`);
    slices.push(slice);
    execFileSync(
      "xcrun",
      [
        "swiftc",
        "-O",
        "-module-cache-path",
        cache,
        "-swift-version",
        "5",
        "-target",
        `${arch}-apple-macos14`,
        path.join(source, "main.swift"),
        "-Xlinker",
        "-sectcreate",
        "-Xlinker",
        "__TEXT",
        "-Xlinker",
        "__info_plist",
        "-Xlinker",
        path.join(source, "Info.plist"),
        "-o",
        slice,
      ],
      { stdio: "inherit" },
    );
  }
  execFileSync("xcrun", ["lipo", "-create", "-output", helper, ...slices], { stdio: "inherit" });
  for (const arch of ["arm64", "x86_64"])
    execFileSync("xcrun", ["lipo", helper, "-verify_arch", arch], { stdio: "inherit" });
} catch (error) {
  await rm(helper, { force: true });
  throw error;
} finally {
  await Promise.all(slices.map((slice) => rm(slice, { force: true })));
  await rm(cache, { recursive: true, force: true });
}
