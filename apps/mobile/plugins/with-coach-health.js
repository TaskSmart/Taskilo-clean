const {
  withAndroidManifest,
  withEntitlementsPlist,
  withInfoPlist,
} = require("expo/config-plugins");

// Apple Health shows this when Coach asks to read a measurement the user turned on.
const HEALTH_SHARE_USAGE =
  "Coach reads measurements you enable, such as steps and sleep, to show them on this phone in Today and private Coach chats. Tap Import to save them to your account.";

module.exports = (config) => {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.NSHealthShareUsageDescription = HEALTH_SHARE_USAGE;
    return cfg;
  });
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults["com.apple.developer.healthkit"] = true;
    return cfg;
  });
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
    manifest["uses-sdk"] ??= [{ $: {} }];
    const [usesSdk] = manifest["uses-sdk"];
    const overrides = (usesSdk.$["tools:overrideLibrary"] ?? "").split(",").filter(Boolean);
    // Coach loads Health Connect only from Android 9 onward. Older supported devices can
    // still run the app and read any already-synced totals.
    usesSdk.$["tools:overrideLibrary"] = [
      ...new Set([...overrides, "androidx.health.connect.client"]),
    ].join(",");
    return cfg;
  });
};
