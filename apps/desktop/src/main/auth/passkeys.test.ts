import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { associatedPasskeyRpIds, PASSKEY_RP_ID, passkeyEntitlements } from "./passkeys.js";

vi.mock("../../passkey-config.js", () => ({ PASSKEY_RP_ID: "chat.example.test" }));

describe("signed desktop passkey associations", () => {
  it("requires a packaged macOS app with an embedded provisioning profile", () => {
    const input = {
      platform: "darwin" as const,
      packaged: true,
      resourcesPath: "/Applications/Taskilo.app/Contents/Resources",
      exists: vi.fn(() => true),
    };
    expect(associatedPasskeyRpIds(input)).toEqual(["chat.example.test"]);
    expect(input.exists).toHaveBeenCalledWith(
      "/Applications/Taskilo.app/Contents/embedded.provisionprofile",
    );
    expect(associatedPasskeyRpIds({ ...input, packaged: false })).toEqual([]);
    expect(associatedPasskeyRpIds({ ...input, platform: "win32" })).toEqual([]);
    expect(associatedPasskeyRpIds({ ...input, exists: () => false })).toEqual([]);
  });
  it("adds the exact app identifier and relying party without changing base permissions", () => {
    const base = "<plist><dict><key>existing-permission</key><true/></dict></plist>";
    const result = passkeyEntitlements(base, "TEAMID0000", "ai.taskilo.desktop");
    expect(result).toContain("<string>TEAMID0000.ai.taskilo.desktop</string>");
    expect(result).toContain("webcredentials:chat.example.test");
    expect(result).toContain("<key>existing-permission</key><true/>");
    expect(result).not.toContain("get-task-allow");
  });
  it("adds development-only entitlement flags only when explicitly requested", () => {
    const result = passkeyEntitlements(
      "<plist><dict></dict></plist>",
      "TEAMID0000",
      "ai.taskilo.desktop",
      { developerMode: true },
    );
    expect(result).toContain("webcredentials:chat.example.test?mode=developer");
    expect(result).toContain("com.apple.security.get-task-allow");
  });
  it.each([
    ["bad-team", "ai.taskilo.desktop"],
    ["TEAMID0000", "<invalid>"],
  ])("rejects invalid signing identifiers", (team, bundle) => {
    expect(() => passkeyEntitlements("<plist><dict></dict></plist>", team, bundle)).toThrow();
  });
  it("refuses to replace an existing associated-domains entitlement", () => {
    expect(() =>
      passkeyEntitlements(
        "<dict><key>com.apple.developer.associated-domains</key></dict>",
        "TEAMID0000",
        "ai.taskilo.desktop",
      ),
    ).toThrow();
  });
});

const root = path.resolve(import.meta.dirname, "../../..");

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  build: {
    appId: string;
    mac: {
      entitlements: string;
      entitlementsInherit: string;
    };
  };
};

const base = readFileSync(path.join(root, pkg.build.mac.entitlements), "utf8");

describe("associatedPasskeyRpIds", () => {
  const resourcesPath = "/Applications/Rakazo.app/Contents/Resources";
  const profile = "/Applications/Rakazo.app/Contents/embedded.provisionprofile";
  it("lists the hosted domain only for a packaged macOS app with an embedded profile", () => {
    const exists = (file: string) => file === profile;
    expect(
      associatedPasskeyRpIds({ platform: "darwin", packaged: true, resourcesPath, exists }),
    ).toEqual([PASSKEY_RP_ID]);
    expect(
      associatedPasskeyRpIds({
        platform: "darwin",
        packaged: true,
        resourcesPath,
        exists: () => false,
      }),
    ).toEqual([]);
    expect(
      associatedPasskeyRpIds({ platform: "darwin", packaged: false, resourcesPath, exists }),
    ).toEqual([]);
    expect(
      associatedPasskeyRpIds({ platform: "win32", packaged: true, resourcesPath, exists }),
    ).toEqual([]);
  });
});

describe("passkeyEntitlements", () => {
  it("adds the application identifier and webcredentials domain to the base entitlements", () => {
    const plist = passkeyEntitlements(base, "ABCDE12345", pkg.build.appId);
    expect(plist.startsWith(base.slice(0, base.lastIndexOf("</dict>")).trimEnd())).toBe(true);
    expect(plist).toContain(
      "<key>com.apple.application-identifier</key>\n    <string>ABCDE12345.ai.taskilo.desktop</string>",
    );
    expect(plist).toContain(
      `<key>com.apple.developer.associated-domains</key>\n    <array>\n      <string>webcredentials:${PASSKEY_RP_ID}</string>\n    </array>\n  </dict>\n</plist>`,
    );
  });
  it("marks a development build that fetches the association itself in developer mode", () => {
    const plist = passkeyEntitlements(base, "ABCDE12345", pkg.build.appId, { developerMode: true });
    expect(plist).toContain(`<string>webcredentials:${PASSKEY_RP_ID}?mode=developer</string>`);
    expect(plist).toContain("<key>com.apple.security.get-task-allow</key>\n    <true/>\n  </dict>");
    expect(passkeyEntitlements(base, "ABCDE12345", pkg.build.appId)).not.toContain(
      "get-task-allow",
    );
  });
  it("keeps helpers on the base entitlements", () => {
    expect(pkg.build.mac.entitlementsInherit).toBe(pkg.build.mac.entitlements);
    expect(base).not.toContain("associated-domains");
    expect(base).not.toContain("application-identifier");
  });
  it("rejects a malformed team or bundle identifier", () => {
    expect(() => passkeyEntitlements(base, "", pkg.build.appId)).toThrow();
    expect(() => passkeyEntitlements(base, "abcde12345", pkg.build.appId)).toThrow();
    expect(() => passkeyEntitlements(base, "ABCDE12345</string>", pkg.build.appId)).toThrow();
    expect(() => passkeyEntitlements(base, "ABCDE12345", "dev rakazo")).toThrow();
    const derived = passkeyEntitlements(base, "ABCDE12345", pkg.build.appId);
    expect(() => passkeyEntitlements(derived, "ABCDE12345", pkg.build.appId)).toThrow();
  });
});

describe("self-hosted passkey domain", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  async function load(rpId: string) {
    vi.doUnmock("../../passkey-config.js");
    vi.stubEnv("TASKILO_PASSKEY_RP_ID", rpId);
    vi.resetModules();
    return import("./passkeys.js");
  }
  it("offers no system passkeys without a configured relying party", async () => {
    const passkeys = await load("");
    expect(passkeys.PASSKEY_RP_ID).toBe("");
    expect(
      passkeys.associatedPasskeyRpIds({
        platform: "darwin",
        packaged: true,
        resourcesPath: "/Applications/Taskilo.app/Contents/Resources",
        exists: () => true,
      }),
    ).toEqual([]);
  });
  it("associates the build with TASKILO_PASSKEY_RP_ID", async () => {
    const passkeys = await load(" Rakazo.Example.org ");
    expect(passkeys.PASSKEY_RP_ID).toBe("rakazo.example.org");
    expect(passkeys.passkeyEntitlements(base, "ABCDE12345", pkg.build.appId)).toContain(
      "<string>webcredentials:rakazo.example.org</string>",
    );
  });
  it.each(["https://rakazo.example.org", "localhost", "192.168.1.20", "rakazo.example.org:8443"])(
    "refuses to sign entitlements for %s",
    async (rpId) => {
      const passkeys = await load(rpId);
      expect(() => passkeys.passkeyEntitlements(base, "ABCDE12345", pkg.build.appId)).toThrow(
        "TASKILO_PASSKEY_RP_ID",
      );
    },
  );
});
