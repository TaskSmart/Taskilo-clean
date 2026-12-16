import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";

import path from "node:path";

import { fileURLToPath } from "node:url";

// tsc only emits the TypeScript sources; the preload bridges and the setup
// window's static assets have to be copied into dist alongside them.
const STATIC_FILES = [
  "preload/preload.cjs",
  "preload/setup-preload.cjs",
  "setup-renderer/setup.css",
  "setup-renderer/setup.js",
];

const TOKENS_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../packages/ui-tokens/src/tokens.css",
);

const TASKILO_MARK_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../packages/brand/assets/logos/taskilo-echo.svg",
);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const dist = path.join(root, "dist");

const distribution = process.env.TASKILO_DISTRIBUTION?.trim() || "self-hosted";

if (distribution !== "self-hosted" && distribution !== "managed") {
  throw new Error("TASKILO_DISTRIBUTION must be either self-hosted or managed");
}

let distributionProfile = { kind: "self-hosted" };

if (distribution === "managed") {
  const rawServerUrl = process.env.TASKILO_MANAGED_SERVER_URL?.trim();
  if (!rawServerUrl) {
    throw new Error("Managed desktop builds require TASKILO_MANAGED_SERVER_URL");
  }
  let serverUrl;
  try {
    const parsed = new URL(rawServerUrl);
    const localHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" ||
        parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "::1");
    if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password) {
      throw new Error();
    }
    serverUrl = parsed.origin;
  } catch {
    throw new Error(
      "TASKILO_MANAGED_SERVER_URL must be an HTTPS origin (or loopback HTTP for local testing)",
    );
  }
  distributionProfile = { kind: "managed", serverUrl };
}

await mkdir(dist, { recursive: true });

// Builds made before the shared brand package used this filename. Remove it so
// an incremental desktop build cannot accidentally ship the retired mark.
await rm(path.join(dist, "taskilo-logo.png"), { force: true });

// Source previews use shared assets directly; packaged windows keep every asset local.
const setupHtml = (await readFile(path.join(root, "src", "setup-renderer", "setup.html"), "utf8"))
  .replaceAll("../../../../packages/ui-tokens/src/tokens.css", "tokens.css")
  .replaceAll("../../../../packages/brand/assets/logos/taskilo-echo.svg", "taskilo-mark.svg");

await Promise.all([
  ...STATIC_FILES.map((file) =>
    copyFile(path.join(root, "src", file), path.join(dist, path.basename(file))),
  ),
  copyFile(TOKENS_FILE, path.join(dist, "tokens.css")),
  copyFile(TASKILO_MARK_FILE, path.join(dist, "taskilo-mark.svg")),
  writeFile(path.join(dist, "setup.html"), setupHtml, "utf8"),
  writeFile(
    path.join(dist, "distribution.json"),
    `${JSON.stringify(distributionProfile, null, 2)}\n`,
    "utf8",
  ),
]);

const passkeyRpId = process.env.TASKILO_PASSKEY_RP_ID?.trim().toLowerCase() || "";

if (
  passkeyRpId &&
  !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(passkeyRpId)
) {
  throw new Error("TASKILO_PASSKEY_RP_ID must be a domain name");
}

await writeFile(
  path.join(dist, "passkey-config.js"),
  `export const PASSKEY_RP_ID = ${JSON.stringify(passkeyRpId)};\n`,
  "utf8",
);
