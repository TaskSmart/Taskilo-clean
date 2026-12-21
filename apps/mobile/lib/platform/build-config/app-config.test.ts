import type { ConfigContext, ExpoConfig } from "expo/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import appConfig from "../../../app.config";

beforeEach(() => {
  vi.stubEnv("EAS_BUILD_PROFILE", "production");
  vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.example.com");
  vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", undefined);
  vi.stubEnv("RAKAZO_APPLE_TEAM_ID", undefined);
  vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", undefined);
  vi.stubEnv("RAKAZO_EXPO_OWNER", undefined);
  vi.stubEnv("STAGING_GOOGLE_SERVICES_JSON", undefined);
  vi.stubEnv("RAKAZO_ANDROID_MAPS_API_KEY", undefined);
  vi.stubEnv("RAKAZO_IOS_MAPS_API_KEY", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const config: ExpoConfig = {
  name: "Example",
  slug: "example",
  android: { package: "com.example.app", permissions: ["POST_NOTIFICATIONS"] },
  ios: { bundleIdentifier: "com.example.app" },
  extra: { example: true },
};

function context(config: ExpoConfig): ConfigContext {
  return { config, projectRoot: "/project", staticConfigPath: null, packageJsonPath: null };
}

const passkeys = {
  ios: { ...config.ios, associatedDomains: ["webcredentials:app.example.com"] },
  extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
};

describe("mobile app config", () => {
  it("passes native map setup to the build without exposing SDK keys in plugin options", () => {
    vi.stubEnv("RAKAZO_ANDROID_MAPS_API_KEY", "example-android-key");
    vi.stubEnv("RAKAZO_IOS_MAPS_API_KEY", "example-ios-key");
    const build = appConfig(context(config));
    expect(build.plugins).toContainEqual(["./plugins/with-street-map", { isolated: false }]);
    expect(JSON.stringify(build)).not.toMatch(/example-(android|ios)-key/);
  });

  it("rejects the Taskilo staging API for a production profile", () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://staging.taskilo.ai");

    expect(() => appConfig(context(config))).toThrow("must point to production");
  });

  it("uses the Taskilo staging API for a staging store build", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "staging-testflight");
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://staging.taskilo.ai");

    expect(appConfig(context(config)).ios?.associatedDomains).toEqual([
      "webcredentials:staging.taskilo.ai",
    ]);
  });

  it.each(["staging-device", "staging-pairing"])(
    "isolates %s from installed apps and their update channel",
    (profile) => {
      vi.stubEnv("EAS_BUILD_PROFILE", profile);
      vi.stubEnv("EXPO_PUBLIC_API_URL", "https://staging.taskilo.ai");
      vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", "com.example.app");
      vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", "configured-project");
      const build = appConfig(
        context({ ...config, updates: { url: "https://example.org/release" } }),
      );
      expect(build).toMatchObject({
        scheme: "taskilo-staging",
        ios: { bundleIdentifier: "com.example.app.stagingcheck" },
        android: { package: "com.example.app.stagingcheck" },
        extra: {
          iosAppGroup: "group.com.example.app.stagingcheck",
          eas: { projectId: "configured-project" },
        },
        updates: { enabled: false },
      });
      expect(build.updates?.url).toBeUndefined();
    },
  );

  it("uses only the staging push file for an isolated Android install", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "staging-device");
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://staging.taskilo.ai");
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/release.json");
    const base = context({
      ...config,
      android: { ...config.android, googleServicesFile: "/build/default.json" },
    });
    expect(appConfig(base).android?.googleServicesFile).toBeUndefined();
    vi.stubEnv("STAGING_GOOGLE_SERVICES_JSON", "/build/staging.json");
    expect(appConfig(base).android?.googleServicesFile).toBe("/build/staging.json");
  });

  it("keeps a local staging build detached from the upstream project", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "staging-device");
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://staging.taskilo.ai");
    const build = appConfig(context({ ...config, extra: { eas: { projectId: "upstream" } } }));
    expect(build.extra?.eas?.projectId).toBeUndefined();
    expect(build.updates).toEqual({ enabled: false });
  });

  it("rejects a production API for a staging store build", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "staging-play");
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://app.taskilo.ai");

    expect(() => appConfig(context(config))).toThrow("must point to Taskilo staging");
  });

  it("loads the Firebase file path while preserving the existing config", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");
    vi.stubEnv("STAGING_GOOGLE_SERVICES_JSON", "/build/staging.json");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ...passkeys,
      android: { ...config.android, googleServicesFile: "/build/google-services.json" },
    });
    expect(config.android).not.toHaveProperty("googleServicesFile");
  });

  it("leaves the config unchanged when no variable applies", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", undefined);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
    const existing = {
      ...config,
      android: { ...config.android, googleServicesFile: "./custom-google-services.json" },
    };

    expect(appConfig(context(existing))).toBe(existing);
    expect(appConfig(context(config))).toBe(config);
  });

  it("advertises remote alerts on Android only with a configured build", () => {
    const base = { ...config, extra: { eas: { projectId: "fixture" } } };
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);
    expect(appConfig(context(base)).extra?.androidRemoteNotifications).toBeUndefined();
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");
    expect(appConfig(context(base)).extra?.androidRemoteNotifications).toBe(true);
  });

  it("adds Android config when none exists", () => {
    vi.stubEnv("GOOGLE_SERVICES_JSON", "/build/google-services.json");
    const { android: _android, ...withoutAndroid } = config;

    expect(appConfig(context(withoutAndroid))).toEqual({
      ...withoutAndroid,
      ...passkeys,
      android: { googleServicesFile: "/build/google-services.json" },
    });
  });

  it("associates the default server's domain for passkeys and keeps other domains", () => {
    vi.stubEnv("EXPO_PUBLIC_API_URL", "https://App.Example.com:8443/api");
    const existing = { ...config, ios: { ...config.ios, associatedDomains: ["applinks:x.test"] } };

    expect(appConfig(context(existing))).toEqual({
      ...config,
      ios: {
        ...config.ios,
        associatedDomains: ["applinks:x.test", "webcredentials:app.example.com"],
      },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
    });
  });

  it("asks a development build to fetch the association itself in developer mode", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("RAKAZO_PASSKEY_DEVELOPER_MODE", "1");

    expect(appConfig(context(config))).toEqual({
      ...config,
      ios: { ...config.ios, associatedDomains: ["webcredentials:app.example.com?mode=developer"] },
      extra: { ...config.extra, passkeyRpIds: ["app.example.com"] },
    });
  });

  it.each([
    "http://app.example.com",
    "https://localhost:3100",
    "https://192.168.1.20",
    "https://[::1]",
    "not a url",
  ])("skips passkey domains for %s", (url) => {
    vi.stubEnv("EAS_BUILD_PROFILE", "development");
    vi.stubEnv("EXPO_PUBLIC_API_URL", url);
    vi.stubEnv("GOOGLE_SERVICES_JSON", undefined);

    expect(appConfig(context(config))).toBe(config);
  });

  it("moves iOS bundle ID, team ID, share app group, and EAS extensions, and detaches upstream Expo defaults when no project ID is given", () => {
    vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", "com.example.rakazo");
    vi.stubEnv("RAKAZO_APPLE_TEAM_ID", "TEAM123456");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.rakazo.app", supportsTablet: true },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.rakazo.app" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "RakazoWidgets",
                    bundleIdentifier: "com.rakazo.app.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.rakazo.app.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.rakazo.app"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ios: {
        bundleIdentifier: "com.example.rakazo",
        supportsTablet: true,
        appleTeamId: "TEAM123456",
        associatedDomains: ["webcredentials:app.example.com"],
      },
      plugins: [
        "expo-router",
        [
          "expo-sharing",
          {
            ios: { enabled: true, appGroupId: "group.com.example.rakazo" },
            android: { enabled: true },
          },
        ],
      ],
      extra: {
        ...passkeys.extra,
        iosAppGroup: "group.com.example.rakazo",
        eas: {
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "RakazoWidgets",
                    bundleIdentifier: "com.example.rakazo.widgets",
                  },
                  {
                    targetName: "expo-sharing-extension",
                    bundleIdentifier: "com.example.rakazo.expo-sharing-extension",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.com.example.rakazo"],
                    },
                  },
                  {
                    targetName: "OtherExt",
                    bundleIdentifier: "org.other.ext",
                    entitlements: {
                      "com.apple.security.application-groups": ["group.org.other"],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      updates: { enabled: false, fallbackToCacheTimeout: 0 },
    });
    expect(actual).not.toHaveProperty("owner");
    expect(upstream.ios?.bundleIdentifier).toBe("com.rakazo.app");
  });

  it("points push tokens and OTA updates at a self-built app's own Expo project", () => {
    vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", "own-project");
    vi.stubEnv("RAKAZO_EXPO_OWNER", "own-owner");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project", build: { keep: true } } },
      updates: { url: "https://u.expo.dev/upstream-project", fallbackToCacheTimeout: 0 },
    };

    expect(appConfig(context(upstream))).toEqual({
      ...upstream,
      ...passkeys,
      owner: "own-owner",
      extra: {
        ...passkeys.extra,
        eas: { projectId: "own-project", build: { keep: true } },
      },
      updates: { url: "https://u.expo.dev/own-project", fallbackToCacheTimeout: 0 },
    });
  });

  it("drops upstream owner when RAKAZO_EXPO_PROJECT_ID is set without RAKAZO_EXPO_OWNER", () => {
    vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      extra: { ...config.extra, eas: { projectId: "upstream-project" } },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ...passkeys,
      extra: {
        ...passkeys.extra,
        eas: { projectId: "own-project" },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("combines self-signed iOS bundle and Expo project overrides without clobbering EAS config", () => {
    vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", "com.example.rakazo");
    vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", "own-project");
    const upstream: ExpoConfig = {
      ...config,
      owner: "upstream",
      ios: { bundleIdentifier: "com.rakazo.app" },
      extra: {
        ...config.extra,
        eas: {
          projectId: "upstream-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.rakazo.app.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/upstream-project" },
    };

    const actual = appConfig(context(upstream));
    expect(actual).toEqual({
      name: upstream.name,
      slug: upstream.slug,
      android: upstream.android,
      ios: {
        bundleIdentifier: "com.example.rakazo",
        associatedDomains: ["webcredentials:app.example.com"],
      },
      extra: {
        ...passkeys.extra,
        iosAppGroup: "group.com.example.rakazo",
        eas: {
          projectId: "own-project",
          build: {
            experimental: {
              ios: {
                appExtensions: [
                  {
                    targetName: "AgentNotifications",
                    bundleIdentifier: "com.example.rakazo.notifications",
                  },
                ],
              },
            },
          },
        },
      },
      updates: { url: "https://u.expo.dev/own-project" },
    });
    expect(actual).not.toHaveProperty("owner");
  });

  it("rejects malformed bundle IDs, team IDs, and Expo project IDs", () => {
    vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", "not a bundle id");
    expect(() => appConfig(context(config))).toThrow(
      "RAKAZO_IOS_BUNDLE_ID must be a reverse-DNS bundle identifier.",
    );

    vi.stubEnv("RAKAZO_IOS_BUNDLE_ID", undefined);
    vi.stubEnv("RAKAZO_APPLE_TEAM_ID", "Team (ABC123)");
    expect(() => appConfig(context(config))).toThrow(
      "RAKAZO_APPLE_TEAM_ID must be a 10-character Apple Developer Team ID.",
    );

    vi.stubEnv("RAKAZO_APPLE_TEAM_ID", undefined);
    vi.stubEnv("RAKAZO_EXPO_PROJECT_ID", "https://u.expo.dev/abc");
    expect(() => appConfig(context(config))).toThrow(
      "RAKAZO_EXPO_PROJECT_ID must be an Expo project ID.",
    );
  });
});
