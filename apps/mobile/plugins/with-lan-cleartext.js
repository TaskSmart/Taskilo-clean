// Debug builds use their own manifest overlay for the development server.
const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withLanCleartext(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) app.$["android:usesCleartextTraffic"] = "false";
    return cfg;
  });
};
