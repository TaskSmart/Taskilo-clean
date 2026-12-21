const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { parseEnv } = require("node:util");
const { withPlugins } = require("expo/config-plugins");

// Plugin options in app.config are also published in Expo's public manifest.
module.exports = function withStreetMap(config, { isolated }) {
  const file = join(__dirname, "..", ".env.maps-staging.local");
  const local = isolated && existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
  const ios = process.env.RAKAZO_IOS_MAPS_API_KEY?.trim() || local.RAKAZO_IOS_MAPS_API_KEY;
  const android =
    process.env.RAKAZO_ANDROID_MAPS_API_KEY?.trim() || local.RAKAZO_ANDROID_MAPS_API_KEY;
  if (!ios && !android) return config;
  config.extra = { ...config.extra, coachIosMap: Boolean(ios), coachNativeMap: Boolean(android) };
  if (android) {
    config.android = {
      ...config.android,
      config: { ...config.android?.config, googleMaps: { apiKey: android } },
    };
  }
  return withPlugins(config, [
    ["react-native-maps", { iosGoogleMapsApiKey: ios, androidGoogleMapsApiKey: android }],
  ]);
};
