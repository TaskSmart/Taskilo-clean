import { readFileSync } from "node:fs";
import { passkeyEntitlements } from "../src/main/auth/passkeys.js";

const basePath = process.argv[2];
if (!basePath) throw new Error("Pass the existing base entitlements plist as the first argument");
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
process.stdout.write(
  passkeyEntitlements(
    readFileSync(basePath, "utf8"),
    process.env.APPLE_TEAM_ID ?? "",
    pkg.build.appId,
    {
      developerMode: process.env.TASKILO_PASSKEY_DEVELOPER_MODE === "1",
    },
  ),
);
